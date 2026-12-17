"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import {
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  PHOTO_MIME_TYPES,
  PRIORITY_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  STATUSES_NEED_NOTE,
  TICKET_BRANCHES,
  TICKET_OWNERS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_SYSTEMS,
  TICKET_TEAMS,
  ticketErrorMessage,
  type TicketPriorityValue,
  type TicketStatusValue,
} from "@/lib/tickets/constants";
import {
  bugCreateSchema,
  bugUpdateSchema,
  featureSchema,
  fieldErrors,
} from "@/lib/tickets/schemas";
import type { BugDetail, FeatureItem } from "@/lib/tickets/types";
import {
  formatVnDateTime,
  jsonInit,
  ticketFetch,
  TicketApiError,
  vnTodayIso,
} from "@/components/tickets/api";

export const inputClass =
  "w-full rounded-lg border border-wewin-border bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-wewin-accent-blue focus:ring-2 focus:ring-wewin-accent-blue/20 disabled:bg-zinc-50 disabled:text-zinc-500";

export const primaryBtn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white transition hover:bg-wewin-navy-hover disabled:cursor-not-allowed disabled:opacity-60";

export const ghostBtn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-wewin-border bg-white px-4 py-2 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60";

export function StatusPill({ status }: { status: TicketStatusValue }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_TONE[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-wewin-navy/50 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-full w-full min-w-0 max-w-2xl flex-col overflow-hidden rounded-2xl border border-wewin-border bg-white shadow-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-wewin-border px-4 py-3">
          <h2 className="text-lg font-bold text-zinc-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">{children}</div>
      </div>
    </div>
  );
}

function Field({
  label,
  error,
  required,
  plain,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  /** Render a plain <div> instead of <label> when the control is a
   * clickable dropzone (a label would forward clicks to the hidden
   * file input and open the picker twice). */
  plain?: boolean;
  children: React.ReactNode;
}) {
  const Wrapper = plain ? "div" : "label";
  return (
    <Wrapper className="block">
      <span className="mb-1 block text-xs font-semibold text-zinc-700">
        {label}
        {required ? <span className="text-rose-500"> *</span> : null}
      </span>
      {children}
      {error ? (
        <span role="alert" className="mt-1 block text-xs text-rose-600">
          {ticketErrorMessage(error)}
        </span>
      ) : null}
    </Wrapper>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
    >
      {message}
    </p>
  );
}

function errorsFromApi(err: unknown): {
  fields: Record<string, string>;
  general: string | null;
} {
  if (err instanceof TicketApiError) {
    const hasFields = Object.keys(err.fields).length > 0;
    return {
      fields: err.fields,
      general: hasFields ? null : ticketErrorMessage(err.code),
    };
  }
  return { fields: {}, general: ticketErrorMessage("SERVER_ERROR") };
}

/** All image files from a drag-drop or clipboard payload (may be several). */
function imageFilesFrom(
  data: DataTransfer | DataTransferItemList | null | undefined,
): File[] {
  if (!data) return [];
  const out: File[] = [];
  const seen = new Set<string>();

  function push(file: File | null) {
    if (!file || !file.type.startsWith("image/")) return;
    const key = `${file.type}:${file.size}:${file.name}:${file.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);
    // Clipboard screenshots often arrive as unnamed blobs — give a usable name.
    if (!file.name || file.name === "image.png" || file.name === "blob") {
      const ext = file.type.split("/")[1] || "png";
      out.push(
        new File([file], `screenshot-${Date.now()}-${out.length + 1}.${ext}`, {
          type: file.type,
          lastModified: file.lastModified || Date.now(),
        }),
      );
      return;
    }
    out.push(file);
  }

  if ("files" in data && data.files) {
    for (const f of Array.from(data.files)) push(f);
  }
  if (out.length) return out;
  for (const item of Array.from("items" in data ? data.items : [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      push(item.getAsFile());
    }
  }
  return out;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Create bug
// ---------------------------------------------------------------------------

export function BugCreateDialog({
  reporterName,
  onClose,
  onSaved,
}: {
  reporterName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [values, setValues] = useState({
    title: "",
    system: "",
    team: "Academic",
    branch: "NTL",
    priority: "normal",
    description: "",
  });
  const [photos, setPhotos] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const previews = useMemo(
    () => photos.map((p) => URL.createObjectURL(p)),
    [photos],
  );
  useEffect(
    () => () => {
      previews.forEach((url) => URL.revokeObjectURL(url));
    },
    [previews],
  );

  function set<K extends keyof typeof values>(key: K, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  }

  /** Append valid incoming files (up to MAX_PHOTOS); report the first problem. */
  const pickPhotos = useCallback(
    (incoming: File[] | FileList | null) => {
      const files = incoming ? Array.from(incoming) : [];
      if (!files.length) return;
      let error: string | null = null;
      const valid: File[] = [];
      for (const file of files) {
        if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
          error ??= "PHOTO_TYPE_INVALID";
          continue;
        }
        if (file.size > MAX_PHOTO_BYTES) {
          error ??= "PHOTO_TOO_LARGE";
          continue;
        }
        valid.push(file);
      }
      const room = MAX_PHOTOS - photos.length;
      if (valid.length > room) {
        error ??= "PHOTOS_TOO_MANY";
        valid.length = Math.max(0, room);
      }
      setErrors((e) => {
        const next = { ...e };
        if (error) next.photo = error;
        else delete next.photo;
        return next;
      });
      if (valid.length) setPhotos((prev) => [...prev, ...valid]);
      if (fileRef.current) fileRef.current.value = "";
    },
    [photos.length],
  );

  // Paste images from clipboard (Win+Shift+S / Ctrl+V) anywhere in the
  // dialog. Only intercept when clipboard has image data so text paste
  // into title/description stays normal.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (saving) return;
      const files = imageFilesFrom(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      pickPhotos(files);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [pickPhotos, saving]);

  function openPicker() {
    if (!saving && photos.length < MAX_PHOTOS) fileRef.current?.click();
  }

  function removePhoto(index: number) {
    if (saving) return;
    setPhotos((prev) => prev.filter((_, i) => i !== index));
    setErrors((e) => {
      const next = { ...e };
      delete next.photo;
      return next;
    });
  }

  function onDragEnter(e: React.DragEvent) {
    if (saving) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function onDragOver(e: React.DragEvent) {
    if (saving) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (saving) return;
    const files = imageFilesFrom(e.dataTransfer);
    if (files.length) {
      pickPhotos(files);
    } else if (e.dataTransfer.files.length) {
      setErrors((prev) => ({ ...prev, photo: "PHOTO_TYPE_INVALID" }));
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setGeneral(null);
    const parsed = bugCreateSchema.safeParse(values);
    const next = parsed.success ? {} : fieldErrors(parsed.error);
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }
    if (!parsed.success) return;

    const fd = new FormData();
    for (const [k, v] of Object.entries(parsed.data)) fd.append(k, v);
    for (const file of photos) fd.append("photos", file);

    setSaving(true);
    try {
      await ticketFetch("/api/tickets/bugs", { method: "POST", body: fd });
      onSaved();
    } catch (err) {
      const { fields, general: g } = errorsFromApi(err);
      setErrors(fields);
      setGeneral(g);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Báo lỗi mới" onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label="Tiêu đề lỗi" required error={errors.title}>
          <input
            className={inputClass}
            value={values.title}
            maxLength={160}
            placeholder="VD: Không lưu được báo bài"
            onChange={(e) => set("title", e.target.value)}
          />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Team báo lỗi" required error={errors.team}>
            <select
              className={inputClass}
              value={values.team}
              onChange={(e) => set("team", e.target.value)}
            >
              {TICKET_TEAMS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Người báo">
            <input className={inputClass} value={reporterName} disabled />
          </Field>
          <Field label="Chi nhánh" error={errors.branch}>
            <select
              className={inputClass}
              value={values.branch}
              onChange={(e) => set("branch", e.target.value)}
            >
              {TICKET_BRANCHES.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </Field>
          <Field label="Hệ thống / ứng dụng" required error={errors.system}>
            <select
              className={inputClass}
              value={values.system}
              onChange={(e) => set("system", e.target.value)}
            >
              <option value="" disabled>
                Chọn hệ thống / ứng dụng
              </option>
              {TICKET_SYSTEMS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          label="Hiện trạng / bước tái hiện lỗi"
          required
          error={errors.description}
        >
          <textarea
            className={`${inputClass} min-h-28 resize-y`}
            value={values.description}
            maxLength={4000}
            placeholder="Đang thao tác gì? Lỗi xuất hiện ở đâu? Kết quả mong muốn là gì?"
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>

        <Field
          label={`Ảnh chụp lỗi — tuỳ chọn (mỗi ảnh tối đa 2 MB, tối đa ${MAX_PHOTOS} ảnh)`}
          plain
          error={errors.photo}
        >
          <div
            onClick={openPicker}
            onDragEnter={onDragEnter}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={`flex min-h-28 cursor-pointer items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 transition ${
              isDragging
                ? "border-wewin-accent-blue bg-wewin-accent-blue-bg/60"
                : photos.length
                  ? "border-wewin-border bg-white hover:border-zinc-300"
                  : "border-zinc-300 bg-zinc-50 hover:border-wewin-accent-blue hover:bg-wewin-accent-blue-bg/40"
            } ${saving ? "pointer-events-none opacity-60" : ""}`}
          >
            {photos.length ? (
              <div className="w-full space-y-2">
                <ul className="space-y-2">
                  {photos.map((file, i) => (
                    <li
                      key={`${file.name}-${file.size}-${i}`}
                      className="flex items-center gap-3"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={previews[i]}
                        alt={`Xem trước ảnh lỗi ${i + 1}`}
                        className="h-14 w-14 shrink-0 rounded-lg border border-wewin-border object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-zinc-900">
                          {file.name}
                        </p>
                        <p className="text-xs text-zinc-500">
                          {formatFileSize(file.size)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removePhoto(i);
                        }}
                        aria-label={`Xóa ảnh ${i + 1}`}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div
                  className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-xs text-zinc-500">
                    {isDragging
                      ? "Thả file ảnh vào đây"
                      : `${photos.length}/${MAX_PHOTOS} ảnh`}
                  </span>
                  <button
                    type="button"
                    onClick={openPicker}
                    disabled={photos.length >= MAX_PHOTOS}
                    className="rounded-lg border border-wewin-border bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {photos.length >= MAX_PHOTOS ? "Đã đủ ảnh" : "Thêm ảnh"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 text-center">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-wewin-accent-blue-bg text-wewin-navy">
                  <ImagePlus className="h-5 w-5" />
                </span>
                <p className="text-sm font-semibold text-zinc-700">
                  {isDragging
                    ? "Thả file ảnh vào đây"
                    : "Dán ảnh từ clipboard (Ctrl+V) hoặc kéo file vào"}
                </p>
                <p className="text-xs text-zinc-500">
                  hoặc{" "}
                  <span className="font-semibold text-wewin-navy underline">
                    bấm để chọn file
                  </span>{" "}
                  · không bắt buộc · mỗi ảnh tối đa 2 MB · tối đa {MAX_PHOTOS}{" "}
                  ảnh
                </p>
              </div>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={PHOTO_MIME_TYPES.join(",")}
            disabled={saving}
            className="hidden"
            onChange={(e) => pickPhotos(e.target.files)}
          />
        </Field>

        <Field label="Mức độ ưu tiên" error={errors.priority}>
          <select
            className={inputClass}
            value={values.priority}
            onChange={(e) => set("priority", e.target.value)}
          >
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </Field>

        <FormError message={general} />

        <div className="sticky -bottom-3 flex flex-wrap justify-end gap-2 border-t border-wewin-border bg-white py-3">
          <button type="button" className={ghostBtn} onClick={onClose}>
            Hủy
          </button>
          <button type="submit" className={primaryBtn} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Gửi ticket
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Bug detail / triage
// ---------------------------------------------------------------------------

export function BugDetailDialog({
  id,
  isAdmin,
  onClose,
  onSaved,
}: {
  id: string;
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [bug, setBug] = useState<BugDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({
    status: "open" as TicketStatusValue,
    priority: "normal" as TicketPriorityValue,
    owner: "",
    resolution: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    ticketFetch<BugDetail>(`/api/tickets/bugs/${id}`)
      .then((data) => {
        if (!alive) return;
        setBug(data);
        setForm({
          status: data.status,
          priority: data.priority,
          owner:
            data.owner &&
            (TICKET_OWNERS as readonly string[]).includes(data.owner)
              ? data.owner
              : "",
          resolution: data.resolution,
        });
      })
      .catch((err) => {
        if (alive) setLoadError(errorsFromApi(err).general);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setGeneral(null);
    const parsed = bugUpdateSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setSaving(true);
    try {
      await ticketFetch(`/api/tickets/bugs/${id}`, jsonInit("PATCH", parsed.data));
      onSaved();
    } catch (err) {
      const { fields, general: g } = errorsFromApi(err);
      setErrors(fields);
      setGeneral(g);
    } finally {
      setSaving(false);
    }
  }

  const needNote = STATUSES_NEED_NOTE.includes(form.status);

  return (
    <Modal title={bug ? "Chi tiết ticket" : "Ticket"} onClose={onClose}>
      {loadError ? <FormError message={loadError} /> : null}
      {!bug && !loadError ? (
        <p className="flex items-center gap-2 py-8 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Đang tải…
        </p>
      ) : null}

      {bug ? (
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="text-base font-bold text-zinc-900">{bug.title}</h3>
            <p className="text-xs text-zinc-500">
              {bug.system} · {bug.team} · {bug.branch} · Báo bởi{" "}
              <strong className="text-zinc-700">{bug.reporterName}</strong> ·{" "}
              {formatVnDateTime(bug.createdAt)}
            </p>
            <p className="whitespace-pre-wrap rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-800">
              {bug.description}
            </p>
            {bug.photos.length ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {bug.photos.map((photo, i) => (
                  <a
                    key={photo.id}
                    href={`/api/tickets/bugs/${bug.id}/attachment/${photo.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/tickets/bugs/${bug.id}/attachment/${photo.id}`}
                      alt={`Ảnh lỗi ${i + 1}`}
                      loading="lazy"
                      className="max-h-72 w-full rounded-lg border border-wewin-border object-contain"
                    />
                  </a>
                ))}
              </div>
            ) : bug.hasPhoto ? (
              <a
                href={`/api/tickets/bugs/${bug.id}/attachment`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/tickets/bugs/${bug.id}/attachment`}
                  alt="Ảnh lỗi"
                  loading="lazy"
                  className="max-h-72 max-w-full rounded-lg border border-wewin-border object-contain"
                />
              </a>
            ) : null}
          </section>

          {isAdmin ? (
            <form onSubmit={submit} noValidate className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Trạng thái xử lý" error={errors.status}>
                  <select
                    className={inputClass}
                    value={form.status}
                    onChange={(e) =>
                      set("status", e.target.value as TicketStatusValue)
                    }
                  >
                    {TICKET_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Mức độ ưu tiên" error={errors.priority}>
                  <select
                    className={inputClass}
                    value={form.priority}
                    onChange={(e) =>
                      set("priority", e.target.value as TicketPriorityValue)
                    }
                  >
                    {TICKET_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="IT phụ trách" error={errors.owner}>
                <select
                  className={inputClass}
                  value={form.owner}
                  onChange={(e) => set("owner", e.target.value)}
                >
                  <option value="">Chưa phân công</option>
                  {TICKET_OWNERS.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Ghi chú xử lý / hướng dẫn user"
                required={needNote}
                error={errors.resolution}
              >
                <textarea
                  className={`${inputClass} min-h-24 resize-y`}
                  value={form.resolution}
                  maxLength={4000}
                  placeholder="Nguyên nhân, cách khắc phục, lý do đợi duyệt..."
                  onChange={(e) => set("resolution", e.target.value)}
                />
              </Field>
              <FormError message={general} />
              <div className="sticky -bottom-3 flex flex-wrap justify-end gap-2 border-t border-wewin-border bg-white py-3">
                <button type="button" className={ghostBtn} onClick={onClose}>
                  Đóng
                </button>
                <button type="submit" className={primaryBtn} disabled={saving}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Lưu ticket
                </button>
              </div>
            </form>
          ) : (
            <section className="space-y-2 rounded-lg border border-wewin-border px-3 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={bug.status} />
                <span className="text-xs text-zinc-500">
                  Ưu tiên: {PRIORITY_LABEL[bug.priority]} · IT phụ trách:{" "}
                  {bug.owner || "Chưa phân công"}
                </span>
              </div>
              <p className="whitespace-pre-wrap text-zinc-700">
                {bug.resolution || "IT chưa có ghi chú xử lý."}
              </p>
            </section>
          )}

          {bug.history.length ? (
            <section>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-zinc-500">
                Lịch sử xử lý
              </h4>
              <ul className="space-y-2">
                {[...bug.history].reverse().map((h) => (
                  <li
                    key={h.id}
                    className="rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600"
                  >
                    <span className="font-semibold text-zinc-800">
                      {formatVnDateTime(h.createdAt)}
                    </span>{" "}
                    · {STATUS_LABEL[h.status]} · {h.owner || "Chưa phân công"} ·{" "}
                    {h.actorName}
                    {h.note ? (
                      <span className="mt-1 block whitespace-pre-wrap text-zinc-700">
                        {h.note}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Feature announcement (ADMIN)
// ---------------------------------------------------------------------------

export function FeatureDialog({
  feature,
  canSave,
  canDelete,
  onClose,
  onSaved,
}: {
  feature: FeatureItem | null;
  canSave: boolean;
  canDelete: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialSystem =
    feature?.system &&
    (TICKET_SYSTEMS as readonly string[]).includes(feature.system)
      ? feature.system
      : "";

  const [values, setValues] = useState({
    title: feature?.title ?? "",
    system: initialSystem,
    version: feature?.version ?? "",
    effectiveDate: feature?.effectiveDate ?? vnTodayIso(),
    description: feature?.description ?? "",
    guide: feature?.guide ?? "",
    url: feature?.url ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function set<K extends keyof typeof values>(key: K, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !canSave) return;
    setGeneral(null);
    const parsed = featureSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setSaving(true);
    try {
      await ticketFetch(
        feature ? `/api/tickets/features/${feature.id}` : "/api/tickets/features",
        jsonInit(feature ? "PATCH" : "POST", parsed.data),
      );
      onSaved();
    } catch (err) {
      const { fields, general: g } = errorsFromApi(err);
      setErrors(fields);
      setGeneral(g);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!feature || !canDelete || saving) return;
    if (!window.confirm("Xóa thông báo này? Hành động không thể hoàn tác.")) {
      return;
    }
    setSaving(true);
    try {
      await ticketFetch(`/api/tickets/features/${feature.id}`, {
        method: "DELETE",
      });
      onSaved();
    } catch (err) {
      setGeneral(errorsFromApi(err).general);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={feature ? (canSave ? "Sửa thông báo" : "Xóa thông báo") : "Thông báo tính năng mới"}
      onClose={onClose}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <fieldset disabled={!canSave} className="space-y-4">
        <Field label="Tên tính năng" required error={errors.title}>
          <input
            className={inputClass}
            value={values.title}
            maxLength={160}
            onChange={(e) => set("title", e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Hệ thống" required error={errors.system}>
            <select
              className={inputClass}
              value={values.system}
              onChange={(e) => set("system", e.target.value)}
            >
              <option value="" disabled>
                Chọn hệ thống
              </option>
              {TICKET_SYSTEMS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ngày áp dụng" required error={errors.effectiveDate}>
            <input
              type="date"
              className={inputClass}
              value={values.effectiveDate}
              onChange={(e) => set("effectiveDate", e.target.value)}
            />
          </Field>
          <Field label="Phiên bản" error={errors.version}>
            <input
              className={inputClass}
              value={values.version}
              maxLength={32}
              placeholder="v1.2"
              onChange={(e) => set("version", e.target.value)}
            />
          </Field>
        </div>
        <Field
          label="Nội dung cập nhật / lợi ích"
          required
          error={errors.description}
        >
          <textarea
            className={`${inputClass} min-h-24 resize-y`}
            value={values.description}
            maxLength={4000}
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>
        <Field label="Hướng dẫn sử dụng" error={errors.guide}>
          <textarea
            className={`${inputClass} min-h-20 resize-y`}
            value={values.guide}
            maxLength={4000}
            onChange={(e) => set("guide", e.target.value)}
          />
        </Field>
        <Field label="Link hướng dẫn (HTTPS)" error={errors.url}>
          <input
            className={inputClass}
            value={values.url}
            maxLength={500}
            placeholder="https://"
            onChange={(e) => set("url", e.target.value)}
          />
        </Field>
        </fieldset>
        <p className="rounded-lg bg-wewin-accent-blue-bg px-3 py-2 text-xs text-wewin-navy">
          Đối tượng: toàn bộ team WeWIN. Thông báo hiển thị ở tab «Tính năng
          mới» và đánh dấu chưa đọc cho từng người dùng.
        </p>
        <FormError message={general} />
        <div className="sticky -bottom-3 flex flex-wrap justify-between gap-2 border-t border-wewin-border bg-white py-3">
          <div>
            {feature && canDelete ? (
              <button
                type="button"
                onClick={() => void remove()}
                disabled={saving}
                className="inline-flex min-h-10 items-center rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              >
                Xóa
              </button>
            ) : null}
          </div>
          <div className="flex gap-2">
            <button type="button" className={ghostBtn} onClick={onClose}>
              Hủy
            </button>
            {canSave && <button type="submit" className={primaryBtn} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {feature ? "Lưu thay đổi" : "Đăng thông báo"}
            </button>}
          </div>
        </div>
      </form>
    </Modal>
  );
}
