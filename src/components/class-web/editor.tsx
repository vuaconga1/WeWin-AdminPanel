"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Send,
  Table2,
  UserRound,
  X,
} from "lucide-react";
import { dayVN, describeCellKey, fieldError, lessonFields, parseClipboardGrid, review } from "@/lib/class-web";
import type { detail, status } from "@/server/class-web/classes";
import { roleLabels, StaffLine } from "./my-classes";
import { ClassRequestError, request, clock, lostAccess, readError } from "./request";
import { asDate, foldText, meaningful } from "@/lib/class-sessions";
import { ClassArchive, Reader } from "./reader";
import { Skeleton } from "./read-state";
import s from "./style.module.css";
import v from "./view.module.css";

type Detail = Awaited<ReturnType<typeof detail>>;
type DeliveryLog = Awaited<ReturnType<typeof status>>;
type Changes = Record<string, { value: string; base: string; resolve?: boolean }>;
type Preview = ReturnType<typeof review> & {
  token: string;
  values: Record<string, string>;
  excludedCount?: number;
  roster?: { code: string; name: string }[];
  test?: { id: string; label: string; skills: string[] } | null;
};
type DialogKind = "quick-att" | "discard-local" | "discard-server" | "unlock";
const tabs = ["Tổng quan", "Điểm danh", "Điểm buổi học", "Báo bài", "Bài kiểm tra", "Nhận xét", "Lịch sử"];
const skillLabels: Record<string, string> = {
  L: "Nghe",
  R: "Đọc",
  W: "Viết",
  S: "Nói",
  "R&W": "Đọc và viết",
};
const channels: Record<string, string> = {
  PORTAL: "Parent Portal",
  ZALO: "Zalo",
  ATTENDANCE: "Điểm danh trung tâm",
  EMAIL: "Email Office",
  STUDENT: "Student Profile",
  AUDIT: "Nhật ký",
};
const outcomes: Record<string, string> = {
  DONE: "Đã cập nhật",
  FAILED: "Lỗi",
  QUEUED: "Đã xếp hàng (chưa phải đã gửi)",
  UNKNOWN: "Cần đối soát",
  SENT: "Đã gửi",
  SKIPPED: "Bỏ qua",
};

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  needsReason,
  reasonLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  needsReason?: boolean;
  reasonLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const titleId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (needsReason) inputRef.current?.focus();
    else confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [needsReason, busy, onCancel]);

  function submit() {
    const trimmed = reason.trim();
    if (needsReason && !trimmed) {
      setMissing(true);
      inputRef.current?.focus();
      return;
    }
    onConfirm(trimmed);
  }

  return (
    <div
      className={s.modalBackdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className={s.modalCard} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className={s.modalHead}>
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className={s.iconBtn}
            aria-label="Đóng hộp thoại"
            disabled={busy}
            onClick={onCancel}
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <p>{message}</p>
        {needsReason && (
          <label className={s.modalField}>
            <span>{reasonLabel || "Lý do (bắt buộc, có ghi nhật ký)"}</span>
            <textarea
              ref={inputRef}
              rows={3}
              value={reason}
              disabled={busy}
              placeholder="Nhập lý do ngắn gọn…"
              onChange={(e) => {
                setReason(e.target.value);
                if (missing) setMissing(false);
              }}
            />
            {missing && <small role="alert">Vui lòng nhập lý do trước khi xác nhận.</small>}
          </label>
        )}
        <div className={s.modalActions}>
          <button type="button" disabled={busy} onClick={onCancel}>
            Hủy
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={danger ? s.dangerBtn : s.primary}
            disabled={busy}
            onClick={submit}
          >
            {busy ? "Đang xử lý…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Editor({ id }: { id: string }) {
  const url = "/api/my-classes/" + id;
  const [editing, setEditing] = useState(false);
  const [data, setData] = useState<Detail>();
  const [log, setLog] = useState<DeliveryLog>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState(dayVN());
  const [tab, setTab] = useState(0);
  const [testId, setTestId] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [changes, setChanges] = useState<Changes>({});
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [retryingSheet, setRetryingSheet] = useState(false);
  const [sent, setSent] = useState("");
  const [frozen, setFrozen] = useState(false);
  const [changedElsewhere, setChangedElsewhere] = useState<Detail>();
  const [older, setOlder] = useState<DeliveryLog>();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [feedbackQuery, setFeedbackQuery] = useState("");
  const [feedbackStudent, setFeedbackStudent] = useState("");
  const [feedbackTableMode, setFeedbackTableMode] = useState(false);

  const local = useRef<Changes>({});
  const gen = useRef(0);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    const g = ++gen.current;
    try {
      const next = await request<Detail>(url);
      if (g === gen.current && !Object.keys(local.current).length) {
        setData(next);
        if (next.mode !== "READ_ONLY") {
          void request<DeliveryLog>(url + "/status")
            .then((history) => {
              if (g === gen.current) setLog(history);
            })
            .catch(() => {
              if (g === gen.current) setLog(undefined);
            });
        }
        setError("");
        setFrozen(false);
        setRetryingSheet(false);
        setChangedElsewhere(undefined);
      }
    } catch (e) {
      if (g === gen.current) {
        setError(readError(e));
        setData((prev) =>
          prev?.mode === "READ_ONLY" &&
          !lostAccess(e) &&
          new Date(prev.accessUntil).getTime() > Date.now()
            ? prev
            : undefined,
        );
        setPreview(undefined);
      }
    }
  }, [url]);

  useEffect(() => {
    if (!data) return;
    const t = setTimeout(() => {
      if (Object.keys(local.current).length) {
        setError(
          "Phiên xác minh phân công đã hết hạn. Bản nhập của bạn vẫn đang giữ trên màn hình — hãy tải lại sau khi sao chép nếu cần.",
        );
        setFrozen(true);
      } else {
        setData(undefined);
        setLog(undefined);
        setError("Cần xác minh lại phân công. Vui lòng tải lại.");
      }
    }, Math.max(0, new Date(data.accessUntil).getTime() - Date.now()));
    return () => clearTimeout(t);
  }, [data]);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (!document.hidden && !Object.keys(local.current).length && !inFlight.current) void load();
    };
    const t = setInterval(refresh, 20000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setPreview(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, busy]);

  const board = data?.board;
  const test = board?.tests.find((t) => t.id === testId) || board?.tests.at(-1);
  const unit = tab === 4 || tab === 5 ? "T:" + (test?.id || "") : "D:" + day;
  const session = data?.sessions.find((x) => x.unit === unit);
  const override = !!data?.manager && !!session?.edition;
  const locked = !!session?.locked || (!!session?.edition && !data?.manager);
  const old = Object.fromEntries((data?.drafts || []).map((d) => [d.key, d.value]));
  const value = (key: string) => changes[key]?.value ?? old[key] ?? board?.values[key] ?? "";
  const pending = Object.keys(changes).length > 0;

  function update(batch: Changes) {
    local.current = batch;
    setChanges(batch);
    setPreview(undefined);
    setSent("");
    setError("");
    setFrozen(false);
    setRetryingSheet(false);
    setChangedElsewhere(undefined);
    gen.current++;
  }

  function edit(key: string, nextVal: string, resolve = false) {
    const prev = local.current;
    update({
      ...prev,
      [key]: {
        value: nextVal,
        base: prev[key]?.base ?? old[key] ?? board?.values[key] ?? "",
        resolve: resolve || prev[key]?.resolve,
      },
    });
  }

  const save = useCallback(async () => {
    if (!board || !data?.canEdit || locked || inFlight.current || !Object.keys(local.current).length) return;
    const batch = local.current;
    const fields = Object.entries(batch).map(([key, item]) => ({ key, ...item }));
    const invalid = fields.find((f) => fieldError(board, unit, f.key, f.value, override));
    if (invalid) {
      setError(fieldError(board, unit, invalid.key, invalid.value, override));
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      await request(url + "/draft", { cycle: board.cycle, unit, changes: fields }, "PATCH");
      setData((prev) =>
        prev
          ? {
              ...prev,
              drafts: [
                ...prev.drafts.filter((x) => !batch[x.key]),
                ...fields.map((f) => ({ key: f.key, value: f.value, conflict: false })),
              ],
            }
          : prev,
      );
      const next = { ...local.current };
      for (const [k, item] of Object.entries(batch)) {
        if (next[k]?.value === item.value) delete next[k];
        else if (next[k]) next[k] = { ...next[k], base: item.value };
      }
      local.current = next;
      setChanges(next);
      setError("");
      setFrozen(false);
      setRetryingSheet(false);
      setChangedElsewhere(undefined);
      if (!Object.keys(next).length) await load();
    } catch (e) {
      if (e instanceof ClassRequestError && e.retryable) {
        setRetryingSheet(true);
        setError("");
        setFrozen(false);
      } else if (e instanceof ClassRequestError && e.status === 401) {
        setRetryingSheet(false);
        setError(
          "Phiên đăng nhập đã hết. Bản nhập của bạn vẫn được giữ trên màn hình — hãy đăng nhập lại rồi bấm Thử lưu lại.",
        );
        setFrozen(true);
      } else {
        setRetryingSheet(false);
        setError((e as Error).message);
        setFrozen(true);
        const g = gen.current;
        try {
          const next = await request<Detail>(url);
          if (g === gen.current && next.board?.cycle === board.cycle) setChangedElsewhere(next);
        } catch {
          /* Keep the unsaved values on this screen. */
        }
      }
    } finally {
      setSaving(false);
      inFlight.current = false;
    }
  }, [board, unit, url, override, load, data?.canEdit, locked]);

  useEffect(() => {
    if (!pending || saving || error || frozen) return;
    const delay = retryingSheet ? 3500 : 1300;
    const t = setTimeout(() => void save(), delay);
    return () => clearTimeout(t);
  }, [changes, pending, save, retry, saving, error, frozen, retryingSheet]);

  useEffect(() => {
    if (!pending) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const keepEditing = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("a[href]") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        e.stopPropagation();
        setSent("Đang có thay đổi chưa lưu. Hãy bấm Lưu ngay hoặc chờ lưu xong trước khi rời lớp.");
      }
    };
    window.addEventListener("beforeunload", prevent);
    document.addEventListener("click", keepEditing, true);
    return () => {
      window.removeEventListener("beforeunload", prevent);
      document.removeEventListener("click", keepEditing, true);
    };
  }, [pending]);

  async function act(action: string, reason?: string) {
    if (busy || pending || !board || inFlight.current) return;
    inFlight.current = true;
    gen.current++;
    setBusy(true);
    setError("");
    try {
      const result = await request<Preview>(url + "/" + action, {
        unit,
        cycle: board.cycle,
        token: preview?.token,
        reason,
      });
      if (action === "preview") {
        setPreview(result);
      } else {
        setPreview(undefined);
        setSent(
          action === "publish"
            ? "Đã tiếp nhận lượt gửi. Theo dõi tiến độ từng kênh bên dưới (đã xếp hàng chưa phải đã gửi)."
            : action === "discard"
              ? "Đã đối soát và bỏ nháp chờ ghi."
              : "Đã mở khóa buổi/bài, có ghi nhật ký.",
        );
        await load();
      }
    } catch (e) {
      setError((e as Error).message);
      setPreview(undefined);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  function retrySaveNow() {
    setError("");
    setFrozen(false);
    setRetryingSheet(false);
    setChangedElsewhere(undefined);
    setRetry((n) => n + 1);
  }

  if (!data && !error) return <Skeleton label="Đang mở lớp…" />;
  if (!data) {
    return (
      <p role="status" className={s.block}>
        {error || "Đang mở lớp…"}{" "}
        {error && (
          <button type="button" onClick={load}>
            Tải lại
          </button>
        )}
      </p>
    );
  }

  const startEntry = (section: number, date: string, selectedTest = "") => {
    setTestId(selectedTest);
    setDay(date);
    setTab(section);
    setEditing(true);
    setSent("");
    setPreview(undefined);
    void load();
  };

  if (!editing || data.mode === "READ_ONLY" || (!data.canEdit && !data.canPublish)) {
    return (
      <Reader
        data={data}
        reload={load}
        error={error}
        startEntry={data.mode !== "READ_ONLY" && (data.canEdit || data.canPublish) ? startEntry : undefined}
      />
    );
  }

  const today = dayVN();
  const isTest = tab === 4 || tab === 5;
  const hasUnit = !isTest || !!test;
  const hasLiveDay = !!board && Object.keys(board.values).some((k) => k.startsWith("D:" + day + ":"));
  const crossMonthUnbacked = !isTest && day.slice(0, 7) !== today.slice(0, 7) && !hasLiveDay;
  const stale = !data.updatedAt || Date.now() - new Date(data.updatedAt).getTime() > 300000;
  const disabled =
    !data.canEdit ||
    locked ||
    busy ||
    !!preview ||
    stale ||
    data.readProblem ||
    !board?.members.length ||
    crossMonthUnbacked;
  const blocked = (key: string) => disabled || !board || !!fieldError(board, unit, key, "", override);
  const students = data.roster.filter((r) => board?.members.includes(r.code));
  const cols =
    tab === 1
      ? ["att"]
      : tab === 2
        ? ["daily"]
        : tab === 4
          ? test?.skills.map((_, i) => String(i)) || []
          : ["C", "D", "E", "F", "G", "H", "I"];
  const labels =
    tab === 1
      ? ["Trạng thái"]
      : tab === 2
        ? ["Điểm / nhận xét"]
        : tab === 4
          ? (test?.skills || []).map((k) => skillLabels[k] || k)
          : board?.feedback || [];
  const keyFor = (i: number, j: number) =>
    (tab === 5 ? "F" : unit) + ":" + cols[j] + ":" + students[i].code;
  const attendance = students.map((r) => value("D:" + day + ":att:" + r.code));
  const unmarkedCount = attendance.filter((x) => !x).length;
  const lessonFilledCount = lessonFields.filter((_, i) => meaningful(value(unit + ":lesson:" + i))).length;
  const writing = data.jobs.some((j) => j.kind === "WRITE" && j.state !== "REVIEW");
  const dirty = data.drafts.length > 0 || writing;
  const stopped = dirty && !writing;
  const needsRefresh = !data.updatedAt || Date.now() - new Date(data.updatedAt).getTime() >= 180000;
  const expired = !!board && !isTest && !!fieldError(board, unit, unit + ":lesson:0", "", override);
  const publishing = data.jobs.some((j) => j.kind === "PUBLISH" && j.state !== "REVIEW");
  const sendLabel = isTest
    ? "Gửi điểm và nhận xét"
    : board?.zalo
      ? "Gửi báo bài và tạo tin Zalo"
      : "Gửi báo bài";
  const excluded = data.excluded ?? 0;

  type SaveTone = "locked" | "saving" | "unsaved" | "queued" | "error" | "synced";
  const saveTone: SaveTone = locked
    ? "locked"
    : saving
      ? "saving"
      : retryingSheet && pending
        ? "queued"
        : pending && (frozen || !!error)
          ? "error"
          : pending
            ? "unsaved"
            : stopped || !!data.issue
              ? "error"
              : dirty || stale
                ? "queued"
                : "synced";

  const saveLabel = locked
    ? "Buổi hoặc bài đã khóa"
    : saving
      ? "Đang lưu nháp trên web…"
      : retryingSheet && pending
        ? "Sheet đang ghi lượt trước · Nháp trên máy đang chờ lưu tiếp"
        : pending && (frozen || !!error)
          ? "Chưa lưu được · Xem thông báo phía trên"
          : pending
            ? "Chưa lưu trên web (tự lưu sau 1,3 giây)"
            : stopped || data.issue
              ? "Chưa xác nhận ghi vào Sheet · Cần kiểm tra"
              : dirty
                ? "Đã lưu trên web · Đang chờ ghi vào Google Sheets"
                : stale
                  ? "Đang chờ dữ liệu mới từ Google Sheets"
                  : "Đã đồng bộ với Google Sheets · " + clock(data.updatedAt);

  const canSend =
    board &&
    (!unit.startsWith("T:") || test) &&
    !locked &&
    !pending &&
    !dirty &&
    !busy &&
    !publishing &&
    !expired &&
    !crossMonthUnbacked &&
    students.length > 0 &&
    !needsRefresh &&
    !data.readProblem &&
    !data.issue &&
    !stale;
  const displayedLog = older || log;
  const displayUnit = (key: string) =>
    key.startsWith("D:")
      ? "Buổi " + key.slice(2).split("-").reverse().join("/")
      : board?.tests.find((t) => key === "T:" + t.id)?.label || "Bài kiểm tra đã lưu";

  const filteredFeedbackStudents = students.filter((r) =>
    foldText(r.name + " " + r.code).includes(foldText(feedbackQuery.trim())),
  );
  const feedbackIndex = Math.max(
    0,
    filteredFeedbackStudents.findIndex((r) => r.code === feedbackStudent),
  );
  const activeFeedbackStudent = filteredFeedbackStudents[feedbackIndex];

  function applyQuickAttendance() {
    const next = { ...local.current };
    for (const [i] of students.entries()) {
      const k = keyFor(i, 0);
      if (!value(k) && !blocked(k)) {
        next[k] = {
          value: "Đúng giờ",
          base: next[k]?.base ?? old[k] ?? board?.values[k] ?? "",
        };
      }
    }
    update(next);
    setDialog(null);
  }

  function paste(e: React.ClipboardEvent, i: number, j: number, isMultilineField = false) {
    const raw = e.clipboardData.getData("text");
    const html = e.clipboardData.getData("text/html") || "";
    const fromSheetTable = /<table\b/i.test(html);
    if (!raw.includes("\t") && !raw.includes("\n")) return;
    if (isMultilineField && !raw.includes("\t") && !fromSheetTable) return;
    const rows = parseClipboardGrid(raw);
    if (!rows) {
      e.preventDefault();
      setError("Nội dung dán có định dạng không hợp lệ. Vui lòng dán từng ô hoặc kiểm tra lại vùng sao chép.");
      return;
    }
    if (!rows.length) return;
    if (rows.length === 1 && rows[0].length === 1) {
      if (isMultilineField && !fromSheetTable) return;
      e.preventDefault();
      const k = keyFor(i, j);
      if (blocked(k)) {
        setError("Ô đang bị khóa.");
        return;
      }
      edit(k, rows[0][0]);
      return;
    }
    const width = rows[0].length;
    if (rows.some((row) => row.length !== width)) {
      e.preventDefault();
      setError("Số cột trong vùng dán không đồng đều. Vui lòng kiểm tra lại vùng sao chép trước khi dán.");
      return;
    }
    e.preventDefault();
    const next = { ...local.current };
    for (const [r, row] of rows.entries()) {
      for (const [c, val] of row.entries()) {
        if (!students[i + r] || !cols[j + c] || blocked(keyFor(i + r, j + c))) {
          setError("Vùng dán vượt bảng hoặc có ô đã khóa.");
          return;
        }
        const k = keyFor(i + r, j + c);
        next[k] = { value: val, base: next[k]?.base ?? old[k] ?? board?.values[k] ?? "" };
      }
    }
    update(next);
  }

  const previewVerifiedSkipped = preview
    ? students.filter((st) => preview.skipped.includes(st.code))
    : [];
  const previewExcludedCount = preview
    ? preview.excludedCount ?? Math.max(0, preview.skipped.length - previewVerifiedSkipped.length)
    : 0;
  const previewRecipients = preview
    ? (preview.roster ??
      preview.included.map((code) => data.roster.find((r) => r.code === code) ?? { code, name: code }))
    : [];
  const previewTest = preview && isTest ? (preview.test ?? test ?? null) : null;
  const previewChanged =
    !!preview &&
    !!board &&
    (Object.entries(preview.values).some(([k, v]) => (board.values[k] || "") !== v) ||
      Object.keys(board.values)
        .filter(
          (k) =>
            (k.startsWith(unit + ":") || (isTest && k.startsWith("F:"))) &&
            (k.includes(":lesson:") || preview.included.includes(k.split(":").at(-1)!)),
        )
        .some((k) => (preview.values[k] || "") !== (board.values[k] || "")));

  return (
    <>
      <div className={s.head}>
        <div>
          <small>
            WeWIN Education · {data.code} · {data.branch} · {data.size} học viên
          </small>
          <h1>{data.name}</h1>
          <p>
            {roleLabels(data.roles) || "Quản lý"} · {data.schedule || "Chưa có lịch học"}
          </p>
        </div>
        <div className={s.headActions}>
          {!isTest && tab !== 6 && (
            <label className={s.dateInput}>
              <span>Ngày học</span>
              <input
                type="date"
                value={day}
                max={today}
                disabled={pending || busy}
                onChange={(e) => {
                  if (e.target.value) {
                    setDay(e.target.value);
                    setPreview(undefined);
                    setSent("");
                  }
                }}
              />
            </label>
          )}
          <button
            type="button"
            disabled={pending || saving || busy}
            onClick={() => {
              setPreview(undefined);
              setEditing(false);
            }}
          >
            <Eye size={16} aria-hidden /> Xem lớp
          </button>
        </div>
      </div>

      <div className={s.entryTabs} role="tablist" aria-label="Mục nhập liệu">
        {tabs.map((name, i) => (
          <button
            type="button"
            key={name}
            disabled={pending || busy}
            aria-pressed={tab === i}
            onClick={() => {
              setTab(i);
              setPreview(undefined);
              setSent("");
            }}
          >
            {name}
          </button>
        ))}
      </div>

      {tab !== 6 && (
        <div className={s.statusStrip}>
          <p>
            {data.canPublish
              ? "Dữ liệu tự lưu lên web rồi ghi vào Google Sheets. Chỉ gửi phụ huynh sau khi bạn kiểm tra và xác nhận."
              : "Dữ liệu tự lưu lên web rồi ghi vào Google Sheets. Chưa bật gửi từ web — chờ đồng bộ xong rồi gửi bằng menu trên Sheet."}
          </p>
          {!!excluded && (
            <p className={s.warn}>
              Có {excluded} hồ sơ chưa khớp. Chỉ nhập cho các học viên đã xác nhận; báo Học vụ nếu thiếu học
              viên.
            </p>
          )}
          {locked && <p className={s.warn}>Buổi hoặc bài đã khóa. Liên hệ Học vụ nếu cần đính chính.</p>}
          {crossMonthUnbacked && (
            <p className={s.warn}>
              Buổi học ngày {asDate(day)} thuộc tháng trước hoặc đã lưu trữ. Vui lòng xem trong mục Lịch sử
              hoặc kiểm tra trên Google Sheets.{" "}
              <button
                type="button"
                disabled={pending || busy}
                onClick={() => {
                  setDay(today);
                  setPreview(undefined);
                }}
              >
                Về hôm nay
              </button>
            </p>
          )}
          {!crossMonthUnbacked && tab === 1 && day !== today && !override && (
            <p className={s.warn}>
              Chỉ điểm danh trong ngày học.{" "}
              <button
                type="button"
                disabled={pending || busy}
                onClick={() => {
                  setDay(today);
                  setPreview(undefined);
                }}
              >
                Về hôm nay
              </button>
            </p>
          )}
          {!crossMonthUnbacked && tab !== 1 && expired && (
            <p className={s.warn}>Đã hết hạn nhập liệu (sau 23:00 hôm sau). Liên hệ Học vụ để kiểm tra.</p>
          )}
          {isTest && (
            <p className={s.hint}>
              Điểm nhập dạng <b>4,5/9</b> hoặc <b>4.5/9</b>. Học viên có điểm cần đủ <b>Hướng cải thiện (H)</b>{" "}
              và <b>Tổng quan (I)</b> khi gửi. Các bài kiểm tra dùng chung vùng nhận xét trên Sheet.
            </p>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className={s.alertBox}>
          <div className={s.alertBody}>
            <AlertTriangle size={18} aria-hidden />
            <span>{error}</span>
          </div>
          {pending && (
            <div className={s.tools}>
              <button type="button" className={s.primary} onClick={retrySaveNow}>
                Thử lưu lại
              </button>
              <button type="button" onClick={() => setDialog("discard-local")}>
                Bỏ nháp chưa lưu trên máy này
              </button>
            </div>
          )}
        </div>
      )}

      {data.issue && (
        <div role="alert" className={s.alertBox}>
          <div className={s.alertBody}>
            <AlertTriangle size={18} aria-hidden />
            <span>{data.issue}</span>
          </div>
        </div>
      )}

      {stale && board && (
        <div className={s.warn}>
          Dữ liệu lớp quá 5 phút chưa cập nhật mới. Tạm dừng nhập cho tới khi đọc lại được Google Sheets.{" "}
          <button type="button" onClick={load}>
            Kiểm tra lại
          </button>
        </div>
      )}

      {pending && frozen && (
        <p className={s.warn}>
          Bản nhập của bạn vẫn còn nguyên trên màn hình. Hãy đối chiếu các ô thay đổi bên dưới trước khi lưu
          lại hoặc bỏ nháp.
        </p>
      )}

      {pending &&
        changedElsewhere &&
        Object.entries(changes).map(([key, item]) => {
          const actual =
            changedElsewhere.drafts.find((d) => d.key === key)?.value ??
            changedElsewhere.board?.values[key] ??
            "";
          if (item.base === actual) return null;
          return (
            <div className={s.conflictCard} key={key}>
              <b>Thay đổi đồng thời · {describeCellKey(key, board, data.roster)}</b>
              <div className={s.conflictCompare}>
                <div>
                  <small>Bản đã lưu mới nhất</small>
                  <p>{actual || "(trống)"}</p>
                </div>
                <div>
                  <small>Nội dung bạn vừa nhập</small>
                  <p>{item.value || "(trống)"}</p>
                </div>
              </div>
              <div className={s.tools}>
                <button
                  type="button"
                  onClick={() => {
                    setData(changedElsewhere);
                    const next = { ...changes };
                    delete next[key];
                    update(next);
                  }}
                >
                  Dùng bản đã lưu
                </button>
                <button
                  type="button"
                  className={s.primary}
                  onClick={() => {
                    setData(changedElsewhere);
                    update({ ...changes, [key]: { base: actual, value: item.value } });
                  }}
                >
                  Giữ bản của tôi
                </button>
              </div>
            </div>
          );
        })}

      {data.jobs.some((j) => j.kind === "PUBLISH" && j.state !== "REVIEW") && (
        <p role="status" className={s.infoBox}>
          Đang xử lý phát hành. Không bấm gửi lại trên Google Sheets.
        </p>
      )}
      {data.jobs.some((j) => j.kind === "PUBLISH" && j.state === "REVIEW") && (
        <p className={s.warn}>Có lượt phát hành cần Học vụ đối soát. Xem nhật ký bên dưới.</p>
      )}
      {data.canDiscard && data.manager && board && (data.issue || data.drafts.length > 0) && (
        <div className={s.tools}>
          <button
            type="button"
            disabled={busy || pending}
            onClick={() => setDialog("discard-server")}
          >
            Đối soát và bỏ nháp chờ ghi
          </button>
        </div>
      )}

      {data.drafts
        .filter(
          (x) =>
            x.conflict &&
            (x.key.startsWith(unit + ":") || (unit.startsWith("T:") && x.key.startsWith("F:"))),
        )
        .map((d) => (
          <div key={d.key} className={s.conflictCard}>
            <b>Khác dữ liệu trên Google Sheets · {describeCellKey(d.key, board, data.roster)}</b>
            <div className={s.conflictCompare}>
              <div>
                <small>Đang có trên Google Sheets</small>
                <p>{board?.values[d.key] || "(trống)"}</p>
              </div>
              <div>
                <small>Bản nháp trên web</small>
                <p>{d.value || "(trống)"}</p>
              </div>
            </div>
            <div className={s.tools}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => edit(d.key, board?.values[d.key] || "", true)}
              >
                Dùng bản Google Sheets
              </button>
              <button
                type="button"
                className={s.primary}
                disabled={disabled}
                onClick={() => edit(d.key, d.value, true)}
              >
                Giữ bản trên web
              </button>
            </div>
          </div>
        ))}

      {tab === 6 ? (
        <section className={s.block}>
          <h2>Lịch sử lớp học</h2>
          <ClassArchive url={url + "/history"} initial={day} reload={load} />
        </section>
      ) : !board ? (
        <div className={s.block}>
          Đang chờ tải dữ liệu lớp để nhập liệu.{" "}
          <button type="button" onClick={load}>
            Kiểm tra lại
          </button>
        </div>
      ) : (
        <>
          <section className={s.block}>
            <div className={s.tools}>
              <h2>
                {tabs[tab]}
                {tab === 3 ? ` (${lessonFilledCount}/${lessonFields.length} mục)` : ""}
              </h2>
              {(tab === 4 || tab === 5) && (
                <label className={s.inlinePicker}>
                  <span>Bài kiểm tra</span>
                  <select
                    disabled={pending || busy}
                    value={test?.id || ""}
                    onChange={(e) => {
                      setTestId(e.target.value);
                      setPreview(undefined);
                      setSent("");
                    }}
                  >
                    {board.tests.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {tab === 1 && (
                <button
                  type="button"
                  className={s.quickBtn}
                  disabled={
                    !students.length ||
                    !unmarkedCount ||
                    blocked(keyFor(0, 0)) ||
                    !board.attendance.includes("Đúng giờ")
                  }
                  onClick={() => setDialog("quick-att")}
                >
                  <CheckCheck size={17} aria-hidden />
                  Điểm danh nhanh: Đúng giờ ({unmarkedCount} ô trống)
                </button>
              )}
              {tab === 5 && students.length > 0 && (
                <button
                  type="button"
                  className={s.desktopOnlyBtn}
                  onClick={() => setFeedbackTableMode((x) => !x)}
                >
                  {feedbackTableMode ? (
                    <>
                      <UserRound size={16} aria-hidden /> Nhập từng học viên
                    </>
                  ) : (
                    <>
                      <Table2 size={16} aria-hidden /> Dạng bảng (dán nhanh)
                    </>
                  )}
                </button>
              )}
            </div>

            {tab === 0 && (
              <>
                <StaffLine staff={data.staff} />
                <div className={s.summaryChips}>
                  {board.attendance.map((a) => (
                    <span key={a} className={v.mark} data-kind={a}>
                      {a}: <b>{attendance.filter((val) => val === a).length}</b>
                    </span>
                  ))}
                  <span className={v.mark}>
                    Chưa điểm danh: <b>{unmarkedCount}</b>
                  </span>
                </div>
                <p>
                  Báo bài ngày {asDate(day)}:{" "}
                  <b>
                    {lessonFilledCount > 0 ? `Đã nhập ${lessonFilledCount}/${lessonFields.length} mục` : "Chưa nhập"}
                  </b>{" "}
                  · {board.zalo ? "Lớp có hỗ trợ báo bài qua Zalo" : "Không tạo Zalo hằng buổi"}
                </p>
                <p>
                  Học viên đã xác nhận: <b>{students.length}/{data.size}</b>
                </p>
                <div className={s.tools}>
                  <button type="button" className={s.primary} disabled={pending || busy} onClick={() => setTab(1)}>
                    Mở Điểm danh
                  </button>
                  <button type="button" disabled={pending || busy} onClick={() => setTab(2)}>
                    Nhập điểm buổi học
                  </button>
                  <button type="button" disabled={pending || busy} onClick={() => setTab(3)}>
                    Nhập Báo bài
                  </button>
                </div>
                {(data.manager ? data.roster : students).map((r) => {
                  const statusText = board.members.includes(r.code)
                    ? value(unit + ":att:" + r.code) || "Chưa điểm danh"
                    : "Cần đối chiếu";
                  return (
                    <div key={r.code} className={s.roster}>
                      <span>
                        <b>{r.name}</b>
                        <small>{r.code}</small>
                      </span>
                      <span className={v.mark} data-kind={statusText}>
                        {statusText}
                      </span>
                    </div>
                  );
                })}
              </>
            )}

            {tab === 1 && (
              <>
                {!students.length && <p>Không có học viên khớp bảng lớp. Liên hệ Học vụ.</p>}
                {students.length > 0 && (
                  <>
                    <div className={s.summaryChips}>
                      <span className={v.mark}>
                        Đã điểm danh: <b>{students.length - unmarkedCount}/{students.length}</b>
                      </span>
                      {board.attendance.map((a) => (
                        <span key={a} className={v.mark} data-kind={a}>
                          {a}: <b>{attendance.filter((val) => val === a).length}</b>
                        </span>
                      ))}
                    </div>
                    <div className={s.attList}>
                      {students.map((r, i) => {
                        const k = keyFor(i, 0);
                        const currentVal = value(k);
                        const isBlocked = blocked(k);
                        const err = changes[k] ? fieldError(board, unit, k, currentVal, override) : "";
                        return (
                          <div key={r.code} className={s.attCard}>
                            <div className={s.attStudent}>
                              <b>{r.name}</b>
                              <small>{r.code}</small>
                            </div>
                            <div
                              className={s.attGroup}
                              role="group"
                              aria-label={`Điểm danh ${r.name}`}
                            >
                              {board.attendance.map((opt) => {
                                const selected = currentVal === opt;
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    className={s.attChoice}
                                    data-kind={opt}
                                    aria-pressed={selected}
                                    disabled={isBlocked}
                                    onClick={() => edit(k, selected ? "" : opt)}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </div>
                            {err && <small role="alert">{err}</small>}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}

            {tab === 3 && (
              <div className={s.lessons}>
                {lessonFields.map((label, i) => {
                  const k = unit + ":lesson:" + i;
                  const val = value(k);
                  const err = changes[k] ? fieldError(board, unit, k, val, override) : "";
                  const errId = "err-" + k.replace(/[^a-zA-Z0-9_-]/g, "_");
                  return (
                    <label key={k}>
                      <span>{label}</span>
                      <textarea
                        rows={3}
                        disabled={blocked(k)}
                        value={val}
                        aria-invalid={!!err}
                        aria-describedby={err ? errId : undefined}
                        placeholder={"Nhập " + label.toLowerCase() + "…"}
                        onChange={(e) => edit(k, e.target.value)}
                      />
                      {err && (
                        <small id={errId} role="alert">
                          {err}
                        </small>
                      )}
                    </label>
                  );
                })}
              </div>
            )}

            {tab === 5 && !feedbackTableMode && (
              <>
                {!test && <p>Chưa có nhóm bài kiểm tra hợp lệ trong mẫu lớp.</p>}
                {!students.length ? (
                  <p>Không có học viên khớp bảng lớp. Liên hệ Học vụ.</p>
                ) : (
                  <div className={v.feedback}>
                    <div>
                      <input
                        type="search"
                        aria-label="Tìm học viên để nhận xét"
                        placeholder="Tìm tên hoặc mã học viên…"
                        value={feedbackQuery}
                        onChange={(e) => setFeedbackQuery(e.target.value)}
                      />
                      <div className={v.choices}>
                        {filteredFeedbackStudents.map((r) => {
                          const hasHI =
                            meaningful(value("F:H:" + r.code)) && meaningful(value("F:I:" + r.code));
                          return (
                            <button
                              type="button"
                              key={r.code}
                              aria-pressed={r.code === activeFeedbackStudent?.code}
                              onClick={() => setFeedbackStudent(r.code)}
                            >
                              <span>
                                {r.name} · {r.code}
                              </span>
                              {hasHI && <small className={s.readyTag}>Đủ H/I</small>}
                            </button>
                          );
                        })}
                      </div>
                      {activeFeedbackStudent && (
                        <select
                          className={v.mobileSelect}
                          aria-label="Chọn học viên nhận xét"
                          value={activeFeedbackStudent.code}
                          onChange={(e) => setFeedbackStudent(e.target.value)}
                        >
                          {filteredFeedbackStudents.map((r) => {
                            const hasHI =
                              meaningful(value("F:H:" + r.code)) && meaningful(value("F:I:" + r.code));
                            return (
                              <option key={r.code} value={r.code}>
                                {r.name} · {r.code}
                                {hasHI ? " (Đủ H/I)" : ""}
                              </option>
                            );
                          })}
                        </select>
                      )}
                    </div>

                    {activeFeedbackStudent ? (
                      <div>
                        <div className={v.between}>
                          <div>
                            <h3>
                              {activeFeedbackStudent.name} · {feedbackIndex + 1}/
                              {filteredFeedbackStudents.length}
                            </h3>
                            <small>{activeFeedbackStudent.code}</small>
                          </div>
                          <div className={v.actions}>
                            <button
                              type="button"
                              aria-label="Học viên trước"
                              disabled={!feedbackIndex}
                              onClick={() =>
                                setFeedbackStudent(filteredFeedbackStudents[feedbackIndex - 1].code)
                              }
                            >
                              <ChevronLeft size={18} aria-hidden /> Trước
                            </button>
                            <button
                              type="button"
                              aria-label="Học viên tiếp theo"
                              disabled={feedbackIndex >= filteredFeedbackStudents.length - 1}
                              onClick={() =>
                                setFeedbackStudent(filteredFeedbackStudents[feedbackIndex + 1].code)
                              }
                            >
                              Tiếp <ChevronRight size={18} aria-hidden />
                            </button>
                          </div>
                        </div>

                        <div className={s.criteriaList}>
                          {board.feedback.map((label, j) => {
                            const col = "CDEFGHI"[j];
                            const k = "F:" + col + ":" + activeFeedbackStudent.code;
                            const val = value(k);
                            const err = changes[k] ? fieldError(board, unit, k, val, override) : "";
                            const errId = "err-" + k.replace(/[^a-zA-Z0-9_-]/g, "_");
                            const requiredForSend = col === "H" || col === "I";
                            return (
                              <label key={k} className={s.criteriaField}>
                                <span className={s.criteriaLabel}>
                                  <span>
                                    {label} ({col})
                                  </span>
                                  {requiredForSend && <em className={s.reqBadge}>Cần khi gửi</em>}
                                </span>
                                <textarea
                                  rows={requiredForSend ? 3 : 2}
                                  disabled={blocked(k) || !test}
                                  value={val}
                                  aria-invalid={!!err}
                                  aria-describedby={err ? errId : undefined}
                                  placeholder={"Nhập " + label.toLowerCase() + "…"}
                                  onChange={(e) => edit(k, e.target.value)}
                                />
                                {err && (
                                  <small id={errId} role="alert">
                                    {err}
                                  </small>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <p>Không tìm thấy học viên phù hợp.</p>
                    )}
                  </div>
                )}
              </>
            )}

            {(tab === 2 || tab === 4 || (tab === 5 && feedbackTableMode)) && (
              <>
                {tab >= 4 && !test && <p>Chưa có nhóm bài kiểm tra hợp lệ trong mẫu lớp.</p>}
                {!students.length && <p>Không có học viên khớp bảng lớp. Liên hệ Học vụ.</p>}
                {students.length > 0 && (
                  <div className={s.scroll}>
                    <table>
                      <thead>
                        <tr>
                          <th>Học viên</th>
                          {labels.map((label, j) => (
                            <th key={j}>{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {students.map((r, i) => (
                          <tr key={r.code}>
                            <th scope="row">
                              {r.name}
                              <small>{r.code}</small>
                            </th>
                            {cols.map((col, j) => {
                              const k = keyFor(i, j);
                              const val = value(k);
                              const label = r.name + " · " + labels[j];
                              const err = changes[k] ? fieldError(board, unit, k, val, override) : "";
                              const errId = "err-" + k.replace(/[^a-zA-Z0-9_-]/g, "_");
                              const props = {
                                "aria-label": label,
                                "aria-invalid": !!err,
                                "aria-describedby": err ? errId : undefined,
                                value: val,
                                disabled: blocked(k) || (tab >= 4 && !test),
                                onChange: (
                                  e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
                                ) => edit(k, e.target.value),
                              };
                              return (
                                <td key={col}>
                                  <span className={s.mobile}>{labels[j]}</span>
                                  {tab === 5 ? (
                                    <textarea
                                      rows={3}
                                      {...props}
                                      onPaste={(e) => paste(e, i, j, true)}
                                    />
                                  ) : (
                                    <input
                                      {...props}
                                      onPaste={(e) => paste(e, i, j, false)}
                                      placeholder={tab === 4 ? "VD: 4,5/9" : "Điểm hoặc nhận xét…"}
                                    />
                                  )}
                                  {err && (
                                    <small id={errId} role="alert">
                                      {err}
                                    </small>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </section>

          <div className={s.saveBar} data-tone={saveTone}>
            <div role="status" className={s.saveInfo}>
              <span className={s.saveIcon} aria-hidden>
                {saveTone === "locked" ? (
                  <LockKeyhole size={18} />
                ) : saveTone === "saving" || saveTone === "queued" ? (
                  <LoaderCircle size={18} className={s.spin} />
                ) : saveTone === "error" ? (
                  <AlertTriangle size={18} />
                ) : saveTone === "synced" ? (
                  <CheckCircle2 size={18} />
                ) : (
                  <Clock3 size={18} />
                )}
              </span>
              <div>
                <b>{isTest ? test?.label || "Bài kiểm tra" : "Ngày " + asDate(day)}</b>
                <small>{saveLabel}</small>
              </div>
            </div>
            <div className={s.saveActions}>
              {pending && data.canEdit && (frozen || !!error) && (
                <button type="button" className={s.primary} disabled={saving} onClick={retrySaveNow}>
                  Thử lưu lại
                </button>
              )}
              {pending && data.canEdit && !frozen && !error && (
                <button
                  type="button"
                  className={s.primary}
                  disabled={disabled || saving}
                  onClick={() => void save()}
                >
                  Lưu ngay
                </button>
              )}
              {!pending && (dirty || needsRefresh) && (
                <button type="button" disabled={busy} onClick={load}>
                  <RefreshCw size={15} aria-hidden /> Kiểm tra lại
                </button>
              )}
              {data.canEdit &&
                data.manager &&
                (locked || (unit.startsWith("D:") && day < today && !override)) && (
                  <button
                    type="button"
                    disabled={busy || pending}
                    onClick={() => setDialog("unlock")}
                  >
                    Mở khóa / sửa quá hạn
                  </button>
                )}
              {data.canPublish && hasUnit && !preview && !locked && (
                <button
                  type="button"
                  className={s.primary}
                  disabled={!canSend}
                  onClick={() => void act("preview")}
                >
                  <Send size={15} aria-hidden /> {sendLabel}
                </button>
              )}
              {needsRefresh && data.canPublish && !pending && (
                <small>Chờ lớp cập nhật mới để bật nút gửi.</small>
              )}
            </div>
          </div>

          {sent && (
            <p role="status" className={s.infoBox}>
              {sent}
            </p>
          )}
        </>
      )}

      {displayedLog && displayedLog.pub.length > 0 && (
        <section className={s.block}>
          <div className={s.tools}>
            <h2>Nhật ký phát hành</h2>
            <button type="button" disabled={busy} onClick={load}>
              <RefreshCw size={15} aria-hidden /> Cập nhật tiến độ
            </button>
          </div>
          <p className={s.hint}>
            <b>Đã cập nhật</b> = đã ghi hồ sơ/Portal/Điểm danh · <b>Đã xếp hàng</b> = đã đưa vào bảng Zalo
            trung tâm (chờ hệ thống gửi) · <b>Đã gửi</b> = có biên nhận đã gửi · <b>Cần đối soát</b> = chưa rõ
            kết quả, không tự gửi lại.
          </p>
          {displayedLog.pub.map((x, idx) => {
            const items = displayedLog.deliveries.filter((d) => d.publicationId === x.id);
            const sentCount = items.filter((d) => d.state === "SENT").length;
            const queuedCount = items.filter((d) => d.state === "QUEUED").length;
            const doneCount = items.filter((d) => d.state === "DONE").length;
            const badCount = items.filter((d) => d.state === "FAILED" || d.state === "UNKNOWN").length;
            const autoOpen = idx === 0 && (publishing || badCount > 0 || queuedCount > 0);
            return (
              <details key={x.id} open={autoOpen}>
                <summary>
                  <span>
                    {displayUnit(x.unit)} · {clock(x.createdAt)}
                    {x.edition ? " · Đính chính" : ""}
                  </span>
                  <span className={s.deliverySummary}>
                    {doneCount > 0 && <span className={s.outcomePill} data-outcome="DONE">Cập nhật: {doneCount}</span>}
                    {queuedCount > 0 && (
                      <span className={s.outcomePill} data-outcome="QUEUED">Xếp hàng: {queuedCount}</span>
                    )}
                    {sentCount > 0 && <span className={s.outcomePill} data-outcome="SENT">Đã gửi: {sentCount}</span>}
                    {badCount > 0 && <span className={s.outcomePill} data-outcome="UNKNOWN">Đối soát: {badCount}</span>}
                  </span>
                </summary>
                <div className={s.deliveryList}>
                  {items.map((d) => (
                    <div key={d.channel + d.recipient} className={s.deliveryRow}>
                      <span>
                        <b>{channels[d.channel] || d.channel}</b> · {d.recipient}
                      </span>
                      <span className={s.outcomePill} data-outcome={d.state}>
                        {outcomes[d.state] || d.state}
                      </span>
                      {!(d.channel === "ZALO" && /^[a-f0-9]{32}$/i.test(d.detail)) && d.detail && (
                        <small>{d.detail}</small>
                      )}
                    </div>
                  ))}
                  {!items.length && <p className={s.hint}>Đang chờ Connector tiếp nhận lượt phát hành…</p>}
                </div>
                <Published url={url} publication={x.id} />
              </details>
            );
          })}
          {older && (
            <button type="button" onClick={() => setOlder(undefined)}>
              Mới nhất
            </button>
          )}
          {displayedLog.pub.length === 30 && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const more = await request<DeliveryLog>(
                    url + "/status?cursor=" + displayedLog.pub.at(-1)?.id,
                  );
                  if (more.pub.length) setOlder(more);
                  else setSent("Đã xem hết các lượt phát hành.");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Xem lượt cũ hơn
            </button>
          )}
        </section>
      )}

      {preview && (
        <div
          className={s.modalBackdrop}
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPreview(undefined);
          }}
        >
          <div
            className={`${s.modalCard} ${preview.problems.length ? "" : s.modalCardWide}`}
            role="dialog"
            aria-modal="true"
            aria-label={"Xác nhận " + sendLabel}
          >
            <div className={s.modalHead}>
              <h2>
                {preview.problems.length
                  ? "Chưa đủ điều kiện gửi"
                  : "Xác nhận " + sendLabel.charAt(0).toLowerCase() + sendLabel.slice(1)}
              </h2>
              <button
                type="button"
                className={s.iconBtn}
                aria-label="Đóng hộp thoại"
                disabled={busy}
                onClick={() => setPreview(undefined)}
              >
                <X size={18} aria-hidden />
              </button>
            </div>
            {preview.problems.length > 0 ? (
              <>
                <p>Vui lòng bổ sung các mục sau rồi bấm gửi lại:</p>
                <div className={s.modalProblems}>
                  {preview.problems.map((p, i) => (
                    <p role="alert" key={i}>
                      {p}
                    </p>
                  ))}
                </div>
                <div className={s.modalActions}>
                  <button type="button" className={s.primary} onClick={() => setPreview(undefined)}>
                    Đã hiểu, quay lại sửa
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className={s.modalMeta}>
                  <b>{data.name}</b> ({data.branch}) ·{" "}
                  {previewTest ? previewTest.label : "Ngày " + asDate(day)} ·{" "}
                  <b>{previewRecipients.length} học viên</b>
                  {preview.zalo ? " · Có tạo tin Zalo" : " · Không tạo tin Zalo"}
                </p>
                {previewChanged && (
                  <p role="alert" className={s.modalNotice}>
                    <AlertTriangle size={16} aria-hidden />
                    <span>
                      Dữ liệu trên Google Sheets vừa thay đổi so với lúc mở trang. Nội dung bên dưới là bản mới
                      nhất sẽ được gửi đi.
                    </span>
                  </p>
                )}
                <div className={s.modalBody}>
                  {!isTest && (
                    <div className={s.modalSection}>
                      <h3>Nội dung báo bài sẽ gửi</h3>
                      {lessonFields.map((label, i) => {
                        const key = unit + ":lesson:" + i;
                        const val = (preview.values[key] || "").trim();
                        if (!val) return null;
                        const changed = !!board && (board.values[key] || "").trim() !== val;
                        return (
                          <div key={label} className={s.modalKv} data-changed={changed || undefined}>
                            <small>
                              {label}
                              {changed ? " · Mới cập nhật" : ""}
                            </small>
                            <p>{val}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className={s.modalSection}>
                    <h3>Danh sách học viên ({previewRecipients.length})</h3>
                    <div className={s.modalList}>
                      {previewRecipients.map((r) => {
                        if (isTest && previewTest) {
                          const scoreLine = previewTest.skills
                            .map((sk, i) => {
                              const val = (preview.values[unit + ":" + i + ":" + r.code] || "").trim();
                              return val ? `${skillLabels[sk] || sk}: ${val}` : "";
                            })
                            .filter(Boolean)
                            .join(" · ");
                          const fbLines = Array.from("CDEFGHI")
                            .map((col, idx) => {
                              const val = (preview.values["F:" + col + ":" + r.code] || "").trim();
                              if (!val) return null;
                              return {
                                label: board?.feedback[idx] || col,
                                val,
                              };
                            })
                            .filter(Boolean) as { label: string; val: string }[];
                          return (
                            <div key={r.code} className={s.modalStudent}>
                              <div className={s.modalStudentHead}>
                                <b>{r.name}</b>
                                <small>{r.code}</small>
                              </div>
                              {scoreLine && <p className={s.modalScore}>{scoreLine}</p>}
                              {fbLines.map((item) => (
                                <p key={item.label} className={s.modalSub}>
                                  <b>{item.label}:</b> {item.val}
                                </p>
                              ))}
                            </div>
                          );
                        }
                        const attVal = preview.values[unit + ":att:" + r.code] || "";
                        const dailyVal = (preview.values[unit + ":daily:" + r.code] || "").trim();
                        return (
                          <div key={r.code} className={s.modalStudent}>
                            <div className={s.modalStudentHead}>
                              <span>
                                <b>{r.name}</b> <small>{r.code}</small>
                              </span>
                              {attVal && (
                                <span className={v.mark} data-kind={attVal}>
                                  {attVal}
                                </span>
                              )}
                            </div>
                            {dailyVal && <p className={s.modalSub}>Điểm buổi học: {dailyVal}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  {previewVerifiedSkipped.length > 0 && (
                    <p className={s.warn}>
                      Bỏ qua {previewVerifiedSkipped.length} học viên chưa có điểm bài này:{" "}
                      {previewVerifiedSkipped.map((r) => r.name).join(", ")}.
                    </p>
                  )}
                  {previewExcludedCount > 0 && (
                    <p className={s.warn}>
                      Có {previewExcludedCount} hồ sơ chưa khớp — sẽ không nằm trong đợt gửi này.
                    </p>
                  )}
                  <p className={s.hint}>
                    {preview.zalo
                      ? "Hệ thống sẽ cập nhật hồ sơ học viên, Parent Portal và xếp hàng Zalo trung tâm. Không bấm gửi lại nếu đã gửi trên Google Sheets."
                      : "Hệ thống sẽ cập nhật hồ sơ học viên và Parent Portal. Không bấm gửi lại nếu đã gửi trên Google Sheets."}
                  </p>
                </div>
                <div className={s.modalActions}>
                  <button type="button" disabled={busy} onClick={() => setPreview(undefined)}>
                    Hủy
                  </button>
                  <button
                    type="button"
                    className={s.primary}
                    disabled={!data.canPublish || !canSend || busy || data.mode !== "SEND"}
                    onClick={() => void act("publish")}
                  >
                    {busy ? "Đang gửi…" : "Xác nhận gửi"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {dialog === "quick-att" && (
        <ConfirmDialog
          title="Điểm danh nhanh cả lớp"
          message={`Đánh dấu "Đúng giờ" cho ${unmarkedCount} học viên chưa điểm danh ngày ${asDate(day)}? Các học viên đã chọn trạng thái khác sẽ được giữ nguyên.`}
          confirmLabel={`Đánh dấu ${unmarkedCount} học viên Đúng giờ`}
          onCancel={() => setDialog(null)}
          onConfirm={applyQuickAttendance}
        />
      )}

      {dialog === "discard-local" && (
        <ConfirmDialog
          title="Bỏ nháp chưa lưu trên máy này?"
          message="Các thay đổi chưa lưu lên web ở màn hình này sẽ bị xóa và tải lại dữ liệu mới nhất từ hệ thống."
          confirmLabel="Bỏ nháp chưa lưu"
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            update({});
            void load();
          }}
        />
      )}

      {dialog === "discard-server" && (
        <ConfirmDialog
          title="Đối soát và bỏ nháp chờ ghi"
          message="Bỏ toàn bộ nháp đang chờ ghi của lớp trên hệ thống (không thay đổi Google Sheets). Thao tác sẽ được ghi nhật ký."
          confirmLabel="Xác nhận bỏ nháp"
          danger
          needsReason
          reasonLabel="Lý do đã đối soát (bắt buộc)"
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={(reason) => {
            setDialog(null);
            void act("discard", reason);
          }}
        />
      )}

      {dialog === "unlock" && (
        <ConfirmDialog
          title="Mở khóa / sửa quá hạn"
          message="Cho phép chỉnh sửa lại buổi học đã khóa hoặc quá hạn. Chỉ Học vụ / Admin được thực hiện và thao tác sẽ được ghi nhật ký."
          confirmLabel="Xác nhận mở khóa"
          needsReason
          reasonLabel="Lý do mở khóa (bắt buộc)"
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={(reason) => {
            setDialog(null);
            void act("unlock", reason);
          }}
        />
      )}
    </>
  );
}

function Published({ url, publication }: { url: string; publication: string }) {
  const [lines, setLines] = useState<string[]>([]);
  return (
    <>
      <button
        type="button"
        onClick={async () => {
          try {
            const item = await request<DeliveryLog>(url + "/status?publication=" + publication);
            const data = item.record?.snapshot as {
              values: Record<string, string>;
              unit: string;
              test?: { label: string; skills: string[] };
              roster: { name: string; code: string }[];
            };
            const view: string[] = [];
            if (data.test) view.push(data.test.label);
            else {
              lessonFields.forEach((label, i) =>
                view.push(label + ": " + (data.values[data.unit + ":lesson:" + i] || "—")),
              );
            }
            for (const r of data.roster) {
              view.push(r.name + " (" + r.code + ")");
              if (data.test) {
                view.push(
                  data.test.skills
                    .map(
                      (val, i) =>
                        (skillLabels[val] || val) + ": " + (data.values[data.unit + ":" + i + ":" + r.code] || "—"),
                    )
                    .join(" · "),
                );
                for (const [i, label] of [
                  "Nghe",
                  "Nói",
                  "Đọc và viết",
                  "Bài tập",
                  "Tham gia",
                  "Hướng cải thiện",
                  "Tổng quan",
                ].entries()) {
                  const val = data.values["F:" + "CDEFGHI"[i] + ":" + r.code];
                  if (val) view.push(label + ": " + val);
                }
              } else {
                view.push(
                  [data.values[data.unit + ":att:" + r.code], data.values[data.unit + ":daily:" + r.code]]
                    .filter(Boolean)
                    .join(" · "),
                );
              }
            }
            setLines(view);
          } catch (e) {
            setLines([(e as Error).message]);
          }
        }}
      >
        Xem bản phát hành
      </button>
      {lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </>
  );
}
