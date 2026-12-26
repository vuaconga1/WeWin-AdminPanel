"use client";

import { useRef, useState } from "react";
import { Check, EllipsisVertical, Flag, Loader2 } from "lucide-react";

export function ConversationStatusMenu({ title, unresolved, onChange }: {
  title: string;
  unresolved: boolean;
  onChange: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const Icon = unresolved ? Check : Flag;
  return (
    <div
      className="absolute right-1 top-1/2 -translate-y-1/2"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-label={`Tùy chọn hội thoại ${title}`}
        aria-expanded={open}
        disabled={saving}
        onClick={event => {
          event.currentTarget.focus();
          setOpen(value => !value);
        }}
        className="grid h-9 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-black/5 hover:text-zinc-900 aria-expanded:bg-black/5"
      >
        {saving ? <Loader2 className="size-4 animate-spin" /> : <EllipsisVertical className="size-4" />}
      </button>
      {open && (
        <button
          type="button"
          onMouseDown={event => event.preventDefault()}
          className="absolute right-8 top-1/2 flex -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-lg border border-wewin-border bg-white px-2 py-3 text-xs font-medium text-wewin-navy shadow-md hover:bg-green-50"
          onClick={async () => {
            setOpen(false);
            setSaving(true);
            try { await onChange(); } finally { setSaving(false); }
          }}
        >
          <Icon className="size-4 text-green-700" />
          {unresolved ? "Đánh dấu đã giải quyết" : "Đánh dấu chưa giải quyết"}
        </button>
      )}
    </div>
  );
}
