"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Send, UsersRound, X } from "lucide-react";
import { consultationNotice } from "@/lib/zalo/consultation";
import type { ZaloConversationListItemDto } from "@/lib/zalo/realtime-events";
import type { ZaloDeskConversationDto } from "@/lib/zalo-desk/realtime-events";
import { ZaloAvatar } from "./zalo-avatar";

type Props = { channel: "oa" | "desk"; accountId: string; name: string; disabled: boolean };
type Recipient = { id: string; name: string; avatarUrl: string | null; note: string };
type Outcome = "sent" | "failed" | "unknown" | "skipped";
const labels = { sent: "Đã gửi", failed: "Bị từ chối", unknown: "Cần kiểm tra", skipped: "Chưa gửi" };

export function MultiSend(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label="Gửi nhiều người"
        title={props.disabled ? (props.channel === "oa" ? "Cần cấp quyền OA" : "Cần kết nối Zalo") : "Gửi nhiều người"}
        disabled={props.disabled} onClick={() => setOpen(true)}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--zd-blue)] hover:bg-blue-50 disabled:opacity-40">
        <UsersRound className="size-4" />
      </button>
      {open && <MultiSendDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

function MultiSendDialog({ channel, accountId, name, disabled, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stop = useRef(false);
  const running = useRef(false);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Recipient[]>([]);
  const [selected, setSelected] = useState<Recipient[]>([]);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<"edit" | "review" | "sending" | "done">("edit");
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const oa = channel === "oa";
  const base = oa ? "/api/zalo/conversations" : "/api/zalo-desk/conversations";
  const editing = phase === "edit";
  const sending = phase === "sending";
  const done = phase === "done";
  const text = draft.trim();
  const sent = Object.values(outcomes).filter(value => value === "sent").length;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { stop.current = true; element.close(); };
  }, []);

  useEffect(() => {
    if (disabled) stop.current = true;
  }, [disabled]);

  useEffect(() => {
    if (!editing) return;
    const controller = new AbortController();
    setLoading(true);
    setNotice("");
    setRows([]);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ take: "100" });
        if (!oa) params.set("accountId", accountId);
        if (query.trim()) params.set("q", query.trim());
        const res = await fetch(`${base}?${params}`, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (controller.signal.aborted) return;
        const people: Recipient[] = oa
          ? (data.conversations as ZaloConversationListItemDto[])
            .filter(c => c.oaId === accountId).map(c => ({
              id: c.id, name: c.customerName, avatarUrl: c.avatarUrl, note: consultationNotice(c.lastInboundAt),
            }))
          : (data.conversations as ZaloDeskConversationDto[])
            .filter(c => c.accountId === accountId && c.threadType === "USER")
            .map(c => ({ id: c.id, name: c.title, avatarUrl: c.avatarUrl, note: "" }));
        setRows(people);
      } catch {
        if (!controller.signal.aborted) setNotice("Không tải được người nhận. Hãy thử tìm lại.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, query.trim() ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [accountId, base, editing, oa, query]);

  function toggle(person: Recipient) {
    setSelected(prev => prev.some(p => p.id === person.id)
      ? prev.filter(p => p.id !== person.id) : [...prev, person]);
  }

  async function send() {
    if (running.current || disabled || phase !== "review" || !text || !selected.length) return;
    running.current = true;
    stop.current = false;
    setNotice("");
    setPhase("sending");
    // One request per conversation keeps the normal permission checks and delivery receipts.
    for (const person of selected) {
      if (stop.current) break;
      let result: Outcome = "unknown";
      try {
        const url = `${base}/${encodeURIComponent(person.id)}/${oa ? "reply" : "send"}`;
        const res = await fetch(url, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }), signal: AbortSignal.timeout(45000),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok) result = "sent";
        else if (res.status >= 400 && res.status < 500) result = "failed";
        if ([401, 403, 429].includes(res.status) || ["ZALO_SESSION_EXPIRED", "ZALO_NOT_AUTHORIZED", "ACCOUNT_NOT_CONNECTED"].includes(data?.code)) {
          stop.current = true;
          setNotice("Đã dừng gửi. Kiểm tra kết nối, quyền gửi hoặc hạn mức của Zalo.");
        }
      } catch {
        stop.current = true;
        setNotice("Kết nối bị gián đoạn. Hãy kiểm tra hội thoại trước khi gửi lại.");
      }
      setOutcomes(prev => ({ ...prev, [person.id]: result }));
    }
    running.current = false;
    setPhase("done");
  }

  return (
    <dialog ref={dialog} aria-labelledby={`multi-${accountId}`} onCancel={event => {
      event.preventDefault();
      if (!running.current) close();
    }} className="fixed inset-0 m-auto w-[min(94vw,480px)] rounded-2xl border border-wewin-border bg-white text-sm text-wewin-navy shadow-xl backdrop:bg-slate-950/35">
      <div className="flex max-h-[88dvh] flex-col">
        <header className="flex items-center justify-between border-b border-wewin-border px-5 py-4">
          <div className="min-w-0">
            <h2 id={`multi-${accountId}`} className="text-base font-semibold">{done ? "Kết quả gửi" : "Gửi nhiều người"}</h2>
            <p className="truncate text-xs text-zinc-500">Gửi riêng từng người từ {name}</p>
          </div>
          <button type="button" aria-label="Đóng" disabled={sending} onClick={close} className="rounded-full p-2 hover:bg-zinc-100 disabled:opacity-30"><X className="size-4" /></button>
        </header>
        {editing && (
          <div className="space-y-2 px-5 pt-3">
            <label className="flex items-center gap-2 rounded-lg bg-zinc-100 px-3 py-2">
              <Search className="size-4 text-zinc-500" />
              <input aria-label="Tìm người nhận" maxLength={120} value={query} onChange={e => setQuery(e.target.value)}
                placeholder="Tìm theo tên hoặc số điện thoại" className="min-w-0 flex-1 bg-transparent outline-none" />
            </label>
            {selected.length > 0 && <div className="flex max-h-20 flex-wrap gap-1 overflow-auto">
              {selected.map(p => <button key={p.id} type="button" onClick={() => toggle(p)}
                className="flex items-center gap-1 rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-800">{p.name}<X className="size-3" /></button>)}
            </div>}
          </div>
        )}
        <div className="min-h-16 max-h-72 overflow-y-auto px-3 py-2">
          {(editing ? rows : selected).map(p => (
            <label key={p.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-zinc-50">
              {editing && <input type="checkbox" checked={selected.some(r => r.id === p.id)} onChange={() => toggle(p)} className="size-4 accent-blue-600" />}
              <ZaloAvatar name={p.name} avatarUrl={p.avatarUrl} sizeClass="size-8" />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span>
                {p.note && !done && <span className="block text-xs text-amber-800">{p.note}</span>}
              </span>
              {(sending || done) && <span className={outcomes[p.id] === "sent" ? "text-xs text-green-700" : "text-xs text-amber-800"}>
                {outcomes[p.id] ? labels[outcomes[p.id]] : done ? labels.skipped : "Đang chờ"}
              </span>}
            </label>
          ))}
          {editing && !rows.length && !notice && <p className="p-3 text-zinc-500">{loading ? "Đang tải…" : "Không tìm thấy hội thoại cá nhân."}</p>}
        </div>
        <div className="space-y-2 border-t border-wewin-border px-5 py-3">
          {editing ? <textarea aria-label="Nội dung gửi" rows={3} value={draft} maxLength={oa ? 2000 : 3000}
            placeholder="Nhập nội dung tin nhắn" onChange={e => setDraft(e.target.value)}
            className="w-full resize-none rounded-lg border border-wewin-border p-3 focus:border-blue-500 focus:outline-none" />
            : <p className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-blue-50 p-3">{text}</p>}
          {oa && !done && <p className="text-xs text-amber-800">Zalo có thể tính phí từng tin sau 48 giờ và từ chối tin ngoài 7 ngày.</p>}
          {notice && <p role="alert" className="text-xs text-rose-700">{notice}</p>}
          {done && sent < selected.length && <p className="text-xs text-amber-800">Kiểm tra các tin chưa có xác nhận trong từng hội thoại trước khi gửi lại.</p>}
          <footer className="flex items-center justify-between gap-2">
            <span aria-live="polite" className="text-xs text-zinc-600">{sending || done ? `Đã gửi ${sent}/${selected.length}` : `Đã chọn ${selected.length} người`}</span>
            {phase === "review" && <button type="button" onClick={() => setPhase("edit")} className="ml-auto p-2">Sửa</button>}
            {sending ? <button type="button" className="p-2 text-rose-700" onClick={() => { stop.current = true; setNotice("Sẽ dừng sau tin đang gửi."); }}>Dừng gửi</button>
              : <button type="button" disabled={!done && (disabled || !text || !selected.length)}
                className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-40"
                onClick={done ? close : editing ? () => { setNotice(""); setPhase("review"); } : () => void send()}>
                {editing ? "Xem lại" : done ? "Đóng" : <><Send className="size-4" />Gửi cho {selected.length} người</>}
              </button>}
          </footer>
        </div>
      </div>
    </dialog>
  );
}
