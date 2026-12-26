"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, MessageCircle, PanelsTopLeft, Plus, Send, Store, UserRound } from "lucide-react";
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

const MESSENGER_URL = "https://www.facebook.com/messages/";
const FANPAGE_URL = "https://www.facebook.com/winwineducation";

function PublicFanpage() {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(500);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const update = () => {
      if (node.clientWidth) setWidth(Math.max(180, Math.min(500, Math.floor(node.clientWidth))));
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, []);
  const params = new URLSearchParams({
    href: FANPAGE_URL, tabs: "timeline", width: String(width), height: "720",
    small_header: "false", adapt_container_width: "true", hide_cover: "false",
    show_facepile: "false", locale: "vi_VN",
  });
  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-wewin-bg p-4 sm:p-6" aria-label="Fanpage WeWIN Education">
      <div ref={container} className="mx-auto w-full max-w-[500px]">
        <h2 className="text-lg font-bold text-wewin-navy">Fanpage WeWIN Education</h2>
        <p className="mb-4 mt-1 text-sm leading-6 text-zinc-600">
          Xem bài đăng công khai của WeWIN. Để trả lời khách hàng, chọn Hộp thư Fanpage và kết nối Trang.
        </p>
        <iframe
          title="Bài đăng Fanpage WeWIN Education trên Facebook"
          src={`https://www.facebook.com/plugins/page.php?${params}`}
          width={width} height={720} loading="lazy"
          className="block max-w-full rounded-xl border border-wewin-border bg-white"
          allow="encrypted-media; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
        />
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Nếu Facebook không hiển thị nội dung, bạn có thể mở Trang trực tiếp.
        </p>
        <a href={FANPAGE_URL} target="_blank" rel="noopener noreferrer"
          className="mt-1 inline-flex items-center gap-1.5 py-2 text-sm font-medium text-wewin-accent-blue hover:underline">
          Mở Fanpage trên Facebook <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
    </section>
  );
}

// Retain the handle across Chat tab changes, without reading Facebook content.
let messengerPopup: Window | null = null;

function openMessenger(node: HTMLElement): boolean {
  const rect = node.getBoundingClientRect();
  const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
  const screenLeft = screen.availLeft ?? 0;
  const screenTop = screen.availTop ?? 0;
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  const browserTop = Math.max(0, window.outerHeight - window.innerHeight - border);
  // Coordinates are approximate. Browser zoom, window chrome and OS policies vary.
  const width = Math.min(screen.availWidth, Math.max(320, Math.round(rect.width)));
  const height = Math.min(screen.availHeight, Math.max(320, Math.round(rect.height)));
  const left = Math.round(Math.max(screenLeft, Math.min(
    screenLeft + screen.availWidth - width, window.screenX + border + rect.left,
  )));
  const top = Math.round(Math.max(screenTop, Math.min(
    screenTop + screen.availHeight - height, window.screenY + browserTop + rect.top,
  )));

  if (messengerPopup && !messengerPopup.closed) {
    // Cross-origin policies may prevent repositioning after Facebook has loaded.
    try { messengerPopup.resizeTo(width, height); } catch { /* Best effort. */ }
    try { messengerPopup.moveTo(left, top); } catch { /* Best effort. */ }
    try {
      messengerPopup.focus();
      return true;
    } catch {
      messengerPopup = null;
    }
  }

  const popup = window.open("about:blank", "_blank",
    `popup,width=${width},height=${height},left=${left},top=${top}`);
  if (!popup) return false;
  try {
    // Disconnect before navigating, so Facebook cannot navigate the WeWIN opener.
    // Opening directly with noopener would return null even on successful opens.
    popup.opener = null;
    const link = popup.document.createElement("a");
    link.href = MESSENGER_URL;
    link.rel = "noreferrer";
    popup.document.body.append(link);
    link.click();
    messengerPopup = popup;
    popup.focus();
    return true;
  } catch {
    popup.close();
    return false;
  }
}

type DesktopWindow = Window & {
  __wewinDesktop?: boolean;
  chrome?: { webview?: { postMessage: (message: string) => void } };
};

function PersonalMessenger({ active }: { active: boolean }) {
  const slot = useRef<HTMLElement>(null);
  const [popupOpened, setPopupOpened] = useState(false);
  const [popupBlocked, setPopupBlocked] = useState(false);

  function showMessenger() {
    if (!slot.current) return;
    const opened = openMessenger(slot.current);
    setPopupOpened(opened);
    setPopupBlocked(!opened);
  }
  useEffect(() => {
    const host = window as DesktopWindow;
    const browser = host.chrome?.webview;
    const node = slot.current;
    if (!host.__wewinDesktop || !browser || !node || !active) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return browser.postMessage("hide");
      // Only the position of the panel is shared with the Windows host.
      browser.postMessage(JSON.stringify({
        x: rect.left / window.innerWidth, y: rect.top / window.innerHeight,
        width: rect.width / window.innerWidth, height: rect.height / window.innerHeight,
      }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      browser.postMessage("hide");
    };
  }, [active]);
  return (
    <section ref={slot} className="flex min-h-0 flex-1 overflow-y-auto bg-wewin-bg px-5 py-8">
      <div className="m-auto w-full max-w-md text-center">
        <div className="mx-auto mb-5 grid size-16 place-items-center rounded-2xl bg-wewin-navy text-white">
          <MessageCircle className="size-8" aria-hidden />
        </div>
        <h2 className="text-xl font-bold text-wewin-navy">Messenger cá nhân</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-zinc-600">
          Mở cửa sổ Facebook tại vị trí vùng Messenger này. Nếu đã đăng nhập Facebook trên trình duyệt, bạn có thể dùng ngay tài khoản đó.
        </p>
        <button type="button" onClick={showMessenger}
          className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-wewin-navy px-5 py-3 text-sm font-semibold text-white hover:bg-wewin-navy-hover">
          <PanelsTopLeft className="size-4" aria-hidden /> {popupOpened ? "Đưa Messenger lên trước" : "Mở Messenger tại đây"}
        </button>
        {popupBlocked && (
          <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Không mở được cửa sổ Messenger. Hãy cho phép cửa sổ bật lên cho WeWIN rồi thử lại, hoặc chọn mở trong tab mới bên dưới.
          </p>
        )}
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Cửa sổ vẫn tách riêng và có thể kéo di chuyển. Bấm nút trên để đưa lên trước và thử căn lại vị trí. Trình duyệt có thể giữ thanh địa chỉ hoặc giới hạn việc căn cửa sổ.
        </p>
        <div className="mt-3">
          <a href={MESSENGER_URL} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 py-2 text-sm font-medium text-wewin-accent-blue hover:underline">
            Mở trong tab mới <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <p className="mt-6 border-t border-wewin-border pt-4 text-xs leading-5 text-zinc-500">
          Trên máy dùng chung, hãy đăng xuất Facebook khi dùng xong. Đăng xuất WeWIN không kết thúc phiên Facebook.
        </p>
      </div>
    </section>
  );
}

export function MessengerApp({ active = true, canConnect, canSend }: Props) {
  const [view, setView] = useState<"page" | "personal" | "inbox">("page");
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
    if (!active || view !== "inbox") return;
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
  }, [active, view, loadPages]);

  useEffect(() => {
    if (!active || view !== "inbox" || !pageId) return;
    void loadConversations(pageId).catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadConversations(pageId).catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [active, view, pageId, loadConversations]);

  useEffect(() => {
    if (!active) return;
    function onAdd() {
      if (!canConnect) return;
      setView("inbox");
      setConnectOpen(true);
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

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-wewin-border px-3 sm:px-5">
        <div className="flex min-w-0 gap-4 overflow-x-auto" role="group" aria-label="Nội dung Messenger">
          {([["Fanpage", "page", Store], ["Hộp thư Fanpage", "inbox", MessageCircle], ["Cá nhân", "personal", UserRound]] as const).map(([label, value, Icon]) => (
            <button key={label} type="button" aria-pressed={view === value}
              onClick={() => {
                setView(value);
                if (value !== "inbox") {
                  setConnectOpen(false);
                  setForm(prev => ({ ...prev, pageAccessToken: "" }));
                }
              }}
              className="flex shrink-0 items-center gap-1.5 border-b-2 border-transparent py-3 text-sm font-medium text-zinc-500 aria-pressed:border-wewin-accent-blue aria-pressed:text-wewin-accent-blue">
              <Icon className="size-4" aria-hidden />{label}
            </button>
          ))}
        </div>
        {view === "inbox" && canConnect && !connectOpen && (
          <button type="button" aria-label="Thêm Fanpage" onClick={() => setConnectOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-medium text-wewin-accent-blue hover:bg-wewin-accent-blue-bg">
            <Plus className="size-4" /><span className="hidden sm:inline">Thêm Fanpage</span>
          </button>
        )}
      </header>
      {view === "page" ? <PublicFanpage /> : view === "personal" ? <PersonalMessenger active={active} /> : loading ? (
        <div className="grid flex-1 place-items-center">
          <Loader2 className="size-7 animate-spin text-wewin-navy" aria-label="Đang tải Fanpage" />
        </div>
      ) : (
      <>
      {error ? (
        <p className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">{error}</p>
      ) : null}
      {canConnect && connectOpen ? (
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
              <button
                type="button"
                className="rounded-lg border border-wewin-border px-4 py-2 text-sm font-semibold text-zinc-700"
                onClick={() => {
                  setConnectOpen(false);
                  setForm(prev => ({ ...prev, pageAccessToken: "" }));
                }}
              >
                Đóng
              </button>
          </div>
        </section>
      ) : null}

      {!pages.length ? (
        <div className="grid flex-1 place-items-center p-5 text-center text-sm text-zinc-500">
          {!connectOpen && (canConnect ? "Chọn Thêm Fanpage để kết nối hộp thư với WeWIN." : "Chưa kết nối Fanpage.")}
        </div>
      ) : <div className="flex min-h-0 flex-1">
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
      </div>}
      </>
      )}
    </div>
  );
}
