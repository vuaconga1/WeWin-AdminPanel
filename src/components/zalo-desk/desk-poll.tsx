"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, Check, Loader2, LockKeyhole, RefreshCw } from "lucide-react";
import type { DeskPoll } from "@/lib/zalo-desk/polls";

const empty: DeskPoll[] = [];

export function useDeskPolls(groupId: string | null) {
  const [data, setData] = useState<{ groupId: string; items: DeskPoll[] }>();
  const [voting, setVoting] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null);
  const current = useRef(groupId);
  const refresh = useCallback(async () => {
    if (!groupId || current.current !== groupId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const res = await fetch(`/api/zalo-desk/conversations/${groupId}/board?polls=1`, {
        signal: controller.signal, credentials: "include",
      });
      if (!res.ok) return;
      const { polls } = await res.json();
      if (!controller.signal.aborted) setData({ groupId, items: polls });
    } catch {
      // Keep the original notifications if Zalo is unavailable.
    }
  }, [groupId]);

  useEffect(() => {
    current.current = groupId;
    setData(undefined);
    setVoting(null);
    void refresh();
    return () => request.current?.abort();
  }, [groupId, refresh]);

  const changeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(changeTimer.current), [groupId]);
  function scheduleRefresh() {
    // A single vote can arrive as both a message and a board event.
    window.clearTimeout(changeTimer.current);
    changeTimer.current = window.setTimeout(refresh, 400);
  }

  function receive(items: DeskPoll[]) {
    if (!groupId || current.current !== groupId) return;
    request.current?.abort();
    setData({ groupId, items });
  }

  async function vote(pollId: number, optionIds: number[]) {
    if (!groupId || voting !== null) return;
    setVoting(pollId);
    try {
      const res = await fetch(`/api/zalo-desk/conversations/${groupId}/actions`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "votePoll", pollId, optionIds }),
      });
      if (!res.ok) throw new Error("VOTE_FAILED");
      const { poll } = await res.json();
      if (current.current !== groupId) return;
      if (poll) {
        request.current?.abort();
        setData(prev => prev?.groupId === groupId
          ? { groupId, items: prev.items.map(item => item.id === pollId ? poll : item) } : prev);
      } else await refresh();
    } catch {
      void refresh();
      throw new Error("Không thể xác nhận phiếu. Vui lòng kiểm tra lại kết quả.");
    } finally {
      if (current.current === groupId) setVoting(null);
    }
  }

  return { items: data?.groupId === groupId ? data.items : empty, voting, vote, receive, refresh, scheduleRefresh };
}

export type PollControls = ReturnType<typeof useDeskPolls>;

export function DeskPollCard({ poll, controls, disabled }: {
  poll: DeskPoll;
  controls: PollControls;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<number[] | null>(null);
  const [error, setError] = useState("");
  const saved = poll.options.filter(o => o.voted).map(o => o.optionId);
  const chosen = draft ?? saved;
  const changed = chosen.length !== saved.length || chosen.some(id => !saved.includes(id));
  const busy = controls.voting !== null || disabled;
  const total = Math.max(poll.numVote, ...poll.options.map(o => o.votes), 1);
  async function submit() {
    setError("");
    try {
      await controls.vote(poll.id, chosen);
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="rounded-xl border border-wewin-border bg-white p-3 text-[13px] text-wewin-navy shadow-sm" aria-label="Bình chọn">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--zd-blue)]">
        <ChartNoAxesColumn size={16} /> Bình chọn
        {poll.anonymous && <span className="font-normal text-zinc-500">· Ẩn danh</span>}
        <button type="button" className="ml-auto rounded p-1 hover:bg-wewin-bg" disabled={busy}
          title="Cập nhật bình chọn" onClick={() => void controls.refresh()}><RefreshCw size={14} /></button>
      </div>
      <h3 className="my-1 break-words text-[15px] font-semibold">{poll.question}</h3>
      <div className="mb-3 flex flex-wrap items-center gap-1 text-xs text-zinc-500">
        {poll.closed ? <><LockKeyhole size={12} /> Đã kết thúc</> :
          poll.allowMultiChoices ? "Chọn nhiều phương án" : "Chọn một phương án"}
        {!poll.hideResults && <span>· {poll.numVote} lượt bình chọn</span>}
      </div>
      <div className="space-y-1.5">
        {poll.options.map(option => {
          const selected = chosen.includes(option.optionId);
          return (
            <button type="button" key={option.optionId} aria-pressed={selected}
              disabled={busy || poll.closed}
              onClick={() => setDraft(selected ? chosen.filter(id => id !== option.optionId)
                : poll.allowMultiChoices ? [...chosen, option.optionId] : [option.optionId])}
              className={`relative flex w-full items-center gap-2 overflow-hidden rounded-lg border bg-zinc-50 p-2 text-left ${selected
                ? "border-[var(--zd-blue)]" : "border-transparent enabled:hover:border-blue-200"}`}>
              <span className="absolute inset-y-0 left-0 bg-wewin-accent-blue-bg" style={{ width: `${100 * option.votes / total}%` }} />
              <span className={`relative grid h-4 w-4 shrink-0 place-items-center border ${poll.allowMultiChoices ? "rounded" : "rounded-full"} ${selected
                ? "border-[var(--zd-blue)] bg-[var(--zd-blue)] text-white" : "border-zinc-400 bg-white"}`}>
                {selected && <Check size={12} strokeWidth={3} />}
              </span>
              <span className="relative min-w-0 flex-1 break-words">{option.content}</span>
              {!poll.hideResults && <span className="relative font-semibold tabular-nums">{option.votes}</span>}
            </button>
          );
        })}
      </div>
      {poll.hideResults && <p className="mt-2 text-xs text-zinc-500">Kết quả hiện sau khi bạn bình chọn.</p>}
      {!poll.closed && <button type="button" onClick={submit} disabled={busy || !changed}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--zd-blue)] py-2 font-semibold text-white disabled:bg-wewin-accent-blue-bg disabled:text-wewin-accent-blue">
        {controls.voting === poll.id && <Loader2 size={14} className="animate-spin" />}
        {!saved.length ? "Bình chọn" : !changed ? "Đã bình chọn" : chosen.length ? "Cập nhật bình chọn" : "Rút phiếu"}
      </button>}
      {error && <p role="alert" className="mt-1 text-xs text-rose-600">{error}</p>}
    </section>
  );
}
