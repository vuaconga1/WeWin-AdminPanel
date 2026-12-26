"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Copy,
  Forward,
  MoreHorizontal,
  Loader2,
  Pin,
  Quote,
  RotateCcw,
  ThumbsUp,
  Trash2,
} from "lucide-react";

export type DeskReactionIcon =
  | "LIKE"
  | "HEART"
  | "HAHA"
  | "WOW"
  | "CRY"
  | "ANGRY";

export const DESK_QUICK_REACTIONS: {
  key: DeskReactionIcon;
  emoji: string;
  label: string;
}[] = [
  { key: "LIKE", emoji: "👍", label: "Thích" },
  { key: "HEART", emoji: "❤️", label: "Yêu thích" },
  { key: "HAHA", emoji: "😂", label: "Haha" },
  { key: "WOW", emoji: "😮", label: "Wow" },
  { key: "CRY", emoji: "😢", label: "Buồn" },
  { key: "ANGRY", emoji: "😡", label: "Giận" },
];

type Props = {
  outbound: boolean;
  canAct: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPin: boolean;
  canUndo: boolean;
  reactions: { icon: string; fromName?: string }[];
  scrollRef: RefObject<HTMLDivElement | null>;
  busy?: boolean;
  children: ReactNode;
  onReply: () => void;
  onForward: () => void;
  onCopy: () => void;
  onPin: () => void;
  onDelete: () => void;
  onUndo: () => void;
  onReact: (icon: DeskReactionIcon) => void;
  checkReaction?: () => Promise<boolean | null>;
};

export function DeskMessageHover({
  outbound,
  canAct,
  canCreate,
  canEdit,
  canDelete,
  canPin,
  canUndo,
  reactions,
  scrollRef,
  busy,
  children,
  onReply,
  onForward,
  onCopy,
  onPin,
  onDelete,
  onUndo,
  onReact,
  checkReaction,
}: Props) {
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showChrome = hovered || menuOpen;
  const showPicker = pickerOpen && canAct && canEdit && !menuOpen;

  useLayoutEffect(() => {
    if (!showPicker) return;
    const scroller = scrollRef.current;
    const bubble = bubbleRef.current;
    const picker = pickerRef.current;
    if (!scroller || !bubble || !picker) return;

    const inset = 6;
    const reposition = () => {
      const pane = scroller.getBoundingClientRect();
      const anchor = bubble.getBoundingClientRect();
      const leftEdge = pane.left + scroller.clientLeft + inset;
      const rightEdge = leftEdge + scroller.clientWidth - 2 * inset;
      const topEdge = pane.top + scroller.clientTop;
      const bottomEdge = topEdge + scroller.clientHeight;
      picker.style.maxWidth = `${Math.max(0, rightEdge - leftEdge)}px`;
      const { width, height } = picker.getBoundingClientRect();
      const preferredLeft = anchor.right - width;
      const left = Math.max(leftEdge, Math.min(preferredLeft, rightEdge - width));
      const above = anchor.bottom - 14 - height;
      const preferredTop = above >= topEdge ? above : anchor.bottom;
      const top = Math.max(topEdge, Math.min(preferredTop, bottomEdge - height));
      picker.style.left = `${left - anchor.left}px`;
      picker.style.top = `${top - anchor.top}px`;
      picker.style.visibility = anchor.bottom > topEdge && anchor.top < bottomEdge
        ? "visible"
        : "hidden";
    };
    reposition();
    const observer = new ResizeObserver(reposition);
    observer.observe(scroller);
    observer.observe(bubble);
    scroller.addEventListener("scroll", reposition, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", reposition);
    };
  }, [outbound, scrollRef, showPicker]);

  useEffect(() => {
    return () => {
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen && !pickerOpen && !unavailable && !checking) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setUnavailable(false);
        checkVersion.current++;
        setPickerOpen(false);
        setMenuOpen(false);
        setHovered(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setUnavailable(false);
        checkVersion.current++;
        setPickerOpen(false);
        setMenuOpen(false);
        setHovered(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, pickerOpen, unavailable, checking]);

  const checkVersion = useRef(0);

  async function togglePicker() {
    setMenuOpen(false);
    setUnavailable(false);
    if (pickerOpen) return setPickerOpen(false);
    if (checkReaction) {
      const version = ++checkVersion.current;
      setChecking(true);
      try {
        const available = await checkReaction();
        if (version !== checkVersion.current || available === null) return;
        if (!available) return setUnavailable(true);
      } finally {
        setChecking(false);
      }
    }
    setPickerOpen(true);
  }

  function clearLeaveTimer() {
    if (leaveTimer.current) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  }

  function onEnter() {
    clearLeaveTimer();
    setHovered(true);
  }

  function onLeave() {
    clearLeaveTimer();
    // Keep the action buttons reachable across the gap.
    leaveTimer.current = setTimeout(() => {
      if (!menuOpen) setHovered(false);
    }, 220);
  }

  const actionBtn =
    "grid h-7 w-7 place-items-center rounded-full border border-[#e5e7eb] bg-white text-[#52647c] shadow-sm hover:bg-[#f0f2f5] disabled:opacity-40";

  return (
    <div
      ref={rootRef}
      className={`group relative flex max-w-full min-w-0 items-end gap-1 ${canAct && canEdit ? "mb-2" : ""} ${
        outbound ? "flex-row-reverse" : "flex-row"
      }`}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <div
        ref={bubbleRef}
        className={`relative flex min-w-0 max-w-full flex-1 flex-col ${
          outbound ? "items-end" : "items-start"
        }`}
      >
        {showPicker ? (
          <div
            ref={pickerRef}
            className="invisible absolute z-20 w-max py-1.5"
          >
            <div
              role="group"
              aria-label="Thả cảm xúc"
              className="flex flex-wrap items-center justify-center gap-0.5 rounded-2xl border border-wewin-border bg-white p-1 shadow-md"
            >
              {DESK_QUICK_REACTIONS.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  title={r.label}
                  aria-label={r.label}
                  disabled={busy}
                  className="grid size-8 shrink-0 place-items-center rounded-full text-lg leading-none hover:bg-wewin-accent-blue-bg focus-visible:outline-2 focus-visible:outline-wewin-accent-blue disabled:opacity-40"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setPickerOpen(false);
                    onReact(r.key);
                  }}
                >
                  {r.emoji}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="relative min-w-0 max-w-full">
          {children}
          {canAct && canEdit && (
            <button
              type="button"
              aria-label="Chọn cảm xúc"
              title="Thả cảm xúc"
              aria-expanded={showPicker}
              disabled={busy || checking}
              className="absolute -bottom-2 right-1 grid size-6 place-items-center rounded-full border border-zinc-100 bg-white text-zinc-500 shadow-sm hover:text-[#005ae0] aria-expanded:text-[#005ae0] disabled:opacity-40"
              onMouseDown={e => e.preventDefault()}
              onClick={() => void togglePicker()}
            >
              {checking ? <Loader2 className="size-3.5 animate-spin" /> : <ThumbsUp className="size-3.5" />}
            </button>
          )}
          {unavailable && checkReaction && (
            <div role="status" className={`absolute bottom-5 z-20 w-52 rounded-lg border border-wewin-border bg-white p-2 text-xs text-zinc-700 shadow-md ${outbound ? "right-0" : "left-0"}`}>
              Chưa có mã gốc của tin này. Hãy thả cảm xúc trên ứng dụng Zalo.
              <button type="button" className="ml-2 text-wewin-accent-blue" onClick={() => setUnavailable(false)}>Đóng</button>
            </div>
          )}
        </div>
        {reactions.length > 0 ? (
          <div className="mt-2 flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-xl border border-wewin-border bg-white px-1.5 py-0.5 text-xs shadow-sm">
            {groupDeskReactions(reactions).map((item) => (
              <span key={item.icon} title={item.names.join(", ") || item.label}>
                {item.emoji}
                {item.count > 1 ? <span className="ml-0.5 text-[10px] text-zinc-500">{item.count}</span> : null}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div
        className={`relative mb-0.5 flex shrink-0 items-center gap-1 transition-opacity ${
          showChrome ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <button
          type="button"
          className={actionBtn}
          title="Trả lời"
          disabled={!canAct || !canCreate || busy}
          onClick={onReply}
        >
          <Quote className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={actionBtn}
          title="Chuyển tiếp"
          disabled={!canAct || !canCreate || busy}
          onClick={onForward}
        >
          <Forward className="h-3.5 w-3.5" />
        </button>
        <div className="relative">
          <button
            type="button"
            className={actionBtn}
            title="Tuỳ chọn"
            disabled={busy}
            onClick={() => {
              setPickerOpen(false);
              setMenuOpen(v => !v);
            }}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
          {menuOpen ? (
            <div
              className={`absolute z-30 w-52 overflow-hidden rounded-xl border border-[#e5e7eb] bg-white py-1 shadow-xl ${
                outbound ? "right-0 bottom-full mb-1" : "left-0 bottom-full mb-1"
              }`}
            >
              <MenuItem
                icon={<Copy className="h-4 w-4" />}
                label="Copy tin nhắn"
                onClick={() => {
                  setMenuOpen(false);
                  onCopy();
                }}
              />
              <MenuItem
                icon={<Pin className="h-4 w-4" />}
                label="Ghim tin nhắn"
                disabled={!canAct || !canEdit || !canPin || busy}
                onClick={() => {
                  setMenuOpen(false);
                  onPin();
                }}
              />
              <div className="my-1 border-t border-[#eef0f2]" />
              {canUndo ? (
                <MenuItem
                  icon={<RotateCcw className="h-4 w-4" />}
                  label="Thu hồi"
                  danger
                  disabled={!canAct || !canDelete || busy}
                  onClick={() => {
                    setMenuOpen(false);
                    onUndo();
                  }}
                />
              ) : null}
              <MenuItem
                icon={<Trash2 className="h-4 w-4" />}
                label="Xóa tin nhắn"
                danger
                disabled={!canAct || !canDelete || busy}
                onClick={() => {
                  setMenuOpen(false);
                  onDelete();
                }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function groupDeskReactions(reactions: { icon: string; fromName?: string }[]) {
  const grouped = new Map<string, { icon: string; emoji: string; label: string; count: number; names: string[] }>();
  for (const reaction of reactions) {
    const hit = DESK_QUICK_REACTIONS.find((row) => row.key === reaction.icon);
    const current = grouped.get(reaction.icon) ?? {
      icon: reaction.icon,
      emoji: hit?.emoji ?? "👍",
      label: hit?.label ?? reaction.icon,
      count: 0,
      names: [],
    };
    current.count += 1;
    if (reaction.fromName) current.names.push(reaction.fromName);
    grouped.set(reaction.icon, current);
  }
  return [...grouped.values()];
}

function MenuItem({
  icon,
  label,
  onClick,
  danger,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] disabled:opacity-40 ${
        danger
          ? "text-[#e11d48] hover:bg-rose-50"
          : "text-[#081c36] hover:bg-[#f0f2f5]"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
