"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { editMentions, mentionSuggestions, type DeskMember, type DeskMention } from "@/lib/zalo-desk/mentions";

export type DeskComposerCaret = {
  focus: () => void;
  setSelectionRange: (start: number, end: number) => void;
  replaceRange?: (start: number, end: number, insert: string) => void;
};

export function useDeskMentions(
  groupId: string | null,
  text: string,
  setText: (value: string) => void,
  composer: RefObject<DeskComposerCaret | HTMLTextAreaElement | null>,
  needMemberNames: boolean,
) {
  const [members, setMembers] = useState<DeskMember[]>([]);
  const [spans, setSpans] = useState<DeskMention[]>([]);
  const [cursor, setCursor] = useState(-1);
  const [active, setActive] = useState(0);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setMembers([]);
    setSpans([]);
    setCursor(-1);
    setLoading(false);
    setFailed(false);
    setPage(0);
    setHasMore(true);
  }, [groupId]);

  const match = groupId && cursor >= 0
    ? text.slice(0, cursor).match(/(?:^|\s)@([^@\n]{0,60})$/u)
    : null;
  const start = match ? cursor - match[1].length - 1 : -1;
  const open = Boolean(match) && !spans.some(span => span.pos === start);
  const query = match?.[1] ?? "";
  const suggestions = useMemo(() => open ? mentionSuggestions(members, query) : [], [members, open, query]);
  const byId = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  useEffect(() => {
    const preload = needMemberNames && page === 0;
    if (!groupId || !hasMore || failed || (!preload && !open)) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void fetch(`/api/zalo-desk/conversations/${groupId}/members?page=${page + 1}&count=40`,
      { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error("MEMBERS_FAILED");
        const data = await res.json();
        if (controller.signal.aborted) return;
        const rows: DeskMember[] = data.members ?? [];
        setMembers(prev => [...new Map([...prev, ...rows].map(m => [m.id, m])).values()]);
        setPage(page + 1);
        setHasMore(Boolean(data.hasMore && rows.some(row => !byId.has(row.id)) && page < 99));
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [groupId, open, page, hasMore, needMemberNames, byId, failed]);

  function change(value: string, caret: number) {
    setSpans(editMentions(text, value, spans));
    setText(value);
    setCursor(caret);
    setActive(0);
  }

  function choose(member: DeskMember) {
    if (!match) return;
    const pos = cursor - match[1].length - 1;
    const label = "@" + member.displayName;
    const next = text.slice(0, pos) + label + " " + text.slice(cursor);
    const end = pos + label.length + 1;
    const input = composer.current;
    input?.focus();
    if (input && "replaceRange" in input) input.replaceRange?.(pos, cursor, `${label} `);
    setSpans([...editMentions(text, next, spans), { uid: member.id, pos, len: label.length }]
      .sort((a,b) => a.pos - b.pos));
    setText(next);
    setCursor(-1);
    input?.setSelectionRange(end, end);
  }

  return {
    byId, suggestions, open, loading, active: Math.min(active, suggestions.length - 1), change, choose,
    failed, retry: () => setFailed(false),
    close: () => setCursor(-1),
    clear: () => { setCursor(-1); setSpans([]); },
    move: (step: number) => setActive((active + step + suggestions.length) % suggestions.length),
    receiveMembers: (rows: DeskMember[], more: boolean) => {
      if (page > 1) return;
      setFailed(false);
      setMembers(rows);
      setPage(1);
      setHasMore(more);
    },
    // trimDeskSendPayload adjusts offsets once when sending.
    payload: groupId ? spans : [],
    restore: (previous: DeskMention[], prefixLength: number) => {
      setSpans(current => [...previous, ...current.map(m => ({ ...m, pos: m.pos + prefixLength }))]);
      setCursor(-1);
    },
  };
}
