"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  DESK_OPERATOR_COLOR_OPTIONS,
  DESK_OPERATOR_COLORS,
  DESK_OPERATOR_NICKNAME_LIMIT,
  defaultDeskOperatorColor,
  type DeskOperatorColor,
  type DeskOperatorDto,
  type DeskOperatorProfileDto,
} from "@/lib/zalo-desk/operator-appearance";

const PROFILE_URL = "/api/zalo-desk/operator-profile";

export function DeskOperatorProfileDialog({ onClose, onSave }: {
  onClose: () => void;
  onSave: (operator: DeskOperatorDto) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [profile, setProfile] = useState<DeskOperatorProfileDto | null>(null);
  const [nickname, setNickname] = useState("");
  const [color, setColor] = useState<DeskOperatorColor | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(PROFILE_URL, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const { profile }: { profile: DeskOperatorProfileDto } = await response.json();
        if (controller.signal.aborted) return;
        setProfile(profile);
        setNickname(profile.nickname ?? "");
        setColor(profile.color);
      } catch {
        if (!controller.signal.aborted) setError("Chưa tải được tùy chỉnh. Vui lòng thử lại.");
      }
    })();
    return () => controller.abort();
  }, [loadAttempt]);

  const normalizedNickname = nickname.trim() || null;
  const changed = profile && (profile.nickname !== normalizedNickname || profile.color !== color);
  const preview = profile ? DESK_OPERATOR_COLORS[color ?? defaultDeskOperatorColor(profile.operator.id)] : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || saving) return;

    setSaving(true);
    setError("");
    try {
      const response = await fetch(PROFILE_URL, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: normalizedNickname, color }),
      });
      if (!response.ok) throw new Error();
      const { profile }: { profile: DeskOperatorProfileDto } = await response.json();
      onSave(profile.operator);
      dialog.current?.close();
    } catch {
      setError("Chưa lưu được tùy chỉnh. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={event => { if (saving) event.preventDefault(); }}
      onClose={onClose}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-wewin-border bg-white p-5 text-sm text-zinc-800 shadow-xl backdrop:bg-wewin-navy/40"
    >
      <h2 id={titleId} className="text-base font-semibold text-wewin-navy">Hiển thị khi trả lời</h2>
      <p className="mt-1 text-zinc-600">Đồng nghiệp sẽ thấy biệt danh và màu của bạn trên tin nhắn gửi qua Zalo Desk.</p>
      <form onSubmit={submit} className="mt-4 space-y-4">
        {profile && preview ? (
          <>
            <label className="block font-medium">
              Biệt danh
              <input
                value={nickname}
                onChange={event => setNickname(event.target.value)}
                placeholder={profile.defaultName}
                maxLength={DESK_OPERATOR_NICKNAME_LIMIT}
                disabled={saving}
                className="mt-1.5 block w-full rounded-lg border border-wewin-border px-3 py-2 font-normal focus:border-wewin-accent-blue focus:outline-none"
              />
            </label>
            <fieldset disabled={saving}>
              <legend className="mb-1.5 font-medium">Màu tin nhắn</legend>
              <div className="flex flex-wrap gap-2">
                <label className="cursor-pointer">
                  <input type="radio" name="desk-operator-color" className="peer sr-only" checked={color === null} onChange={() => setColor(null)} />
                  <span className="inline-flex min-h-9 items-center rounded-full border border-wewin-border px-3 text-xs peer-checked:border-wewin-accent-blue peer-checked:bg-wewin-accent-blue-bg peer-focus-visible:outline-2 peer-focus-visible:outline-wewin-accent-blue">Tự động</span>
                </label>
                {DESK_OPERATOR_COLOR_OPTIONS.map(option => (
                  <label key={option} title={DESK_OPERATOR_COLORS[option].name} className="cursor-pointer">
                    <input
                      type="radio"
                      name="desk-operator-color"
                      aria-label={DESK_OPERATOR_COLORS[option].name}
                      className="peer sr-only"
                      checked={color === option}
                      onChange={() => setColor(option)}
                    />
                    <span className="grid size-9 place-items-center rounded-full border border-wewin-border peer-checked:border-wewin-accent-blue peer-checked:bg-wewin-accent-blue-bg peer-focus-visible:outline-2 peer-focus-visible:outline-wewin-accent-blue">
                      <span className={`size-5 rounded-full ${DESK_OPERATOR_COLORS[option].swatch}`} />
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className={`rounded-lg border p-2.5 ${preview.bubble}`}>
              <span className={`block w-fit max-w-full wrap-break-word rounded px-1.5 py-0.5 text-xs font-semibold ${preview.label}`}>
                {normalizedNickname || profile.defaultName}
              </span>
              <p className="mt-1">Xin chào, mình có thể hỗ trợ gì cho bạn?</p>
            </div>
          </>
        ) : !error ? <p role="status" className="text-zinc-600">Đang tải tùy chỉnh…</p> : null}
        {error ? <p role="alert" className="text-rose-700">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={() => dialog.current?.close()} className="rounded-lg border border-wewin-border px-3 py-2 font-medium hover:bg-zinc-50 disabled:opacity-60">
            Hủy
          </button>
          {!profile && error ? (
            <button type="button" onClick={() => { setError(""); setLoadAttempt(attempt => attempt + 1); }} className="rounded-lg bg-wewin-navy px-3 py-2 font-semibold text-white">
              Thử lại
            </button>
          ) : (
            <button type="submit" disabled={!changed || saving} className="rounded-lg bg-wewin-navy px-3 py-2 font-semibold text-white disabled:opacity-60">
              {saving ? "Đang lưu…" : "Lưu thay đổi"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
