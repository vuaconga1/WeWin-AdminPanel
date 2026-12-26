"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ExternalLink,
  FilePenLine,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Globe,
  LoaderCircle,
  MessageSquarePlus,
  Paperclip,
  Scale,
  ShieldAlert,
  Square,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import {
  ACCEPTED_IMAGE_TYPES,
  classifyLegalFile,
  contextSize,
  MAX_ATTACHMENTS,
  MAX_CONTEXT,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  MAX_QUESTION,
  MAX_TOTAL_FILE_BYTES,
  MAX_TURNS,
  type LegalAttachmentKind,
  type LegalReply,
} from "@/lib/contracts/legal";

const suggestions = [
  {
    Icon: Scale,
    title: "Tư vấn luật",
    prompt:
      "Hãy giải thích quy định áp dụng, những rủi ro dễ bỏ sót và việc WeWIN cần làm.\nTình huống của tôi là ",
  },
  {
    Icon: ShieldAlert,
    title: "Rà soát trước khi ký",
    prompt:
      "Hãy tìm điểm bất lợi, mâu thuẫn và nghĩa vụ còn thiếu. Nêu những điểm WeWIN cần xử lý trước khi ký và đề xuất cách sửa.\nVai trò của WeWIN là ",
  },
  {
    Icon: FilePenLine,
    title: "Soạn điều khoản",
    prompt:
      "Hãy soạn một điều khoản hợp đồng và chỉ ra những điểm cần thương lượng.\nMục tiêu của WeWIN là ",
  },
  {
    Icon: FileSearch,
    title: "Kiểm tra hóa đơn",
    prompt:
      "Hãy rà soát hóa đơn, chỉ rõ thông tin còn thiếu, điểm chưa khớp và những gì cần xác minh trước khi thanh toán.\n",
  },
];

const errors: Record<string, string> = {
  LOGIN_REQUIRED: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  FORBIDDEN_ROLE: "Bạn chưa được cấp quyền Tư vấn luật và hợp đồng.",
  LEGAL_OUT_OF_SCOPE:
    "Trợ lý chỉ tư vấn luật và hợp đồng. Bạn muốn làm rõ quy định, nghĩa vụ hoặc rủi ro pháp lý nào?",
  LEGAL_UNCONFIGURED:
    "Quản trị viên cần cấu hình khóa API Anthropic để sử dụng Claude.",
  LEGAL_CONTEXT_UNAVAILABLE:
    "Không đọc được đầy đủ ngữ cảnh LEGAL DEPARTMENT. Câu hỏi chưa được gửi. Vui lòng báo quản trị viên kiểm tra tài liệu.",
  LEGAL_INSUFFICIENT_CREDITS:
    "Số dư API Claude không đủ. Vui lòng báo quản trị viên kiểm tra thanh toán trong Claude Console.",
  LEGAL_CONFIG_ERROR:
    "Không thể kết nối Claude. Vui lòng nhờ quản trị viên kiểm tra khóa API và quyền sử dụng mô hình.",
  LEGAL_BUSY: "Claude đang bận. Vui lòng thử lại sau.",
  LEGAL_REJECTED:
    "Claude không nhận được yêu cầu. Hãy thử rút ngắn nội dung, kiểm tra tệp hoặc tắt tra cứu web.",
  LEGAL_NO_ANSWER:
    "Chưa nhận được phản hồi hợp lệ. Hãy nêu cụ thể vấn đề pháp lý hoặc điều khoản cần tư vấn.",
  LEGAL_EMPTY_DOCUMENT:
    "Tệp không có văn bản đọc được (ví dụ tệp Word chỉ chứa ảnh quét). Hãy xuất PDF hoặc dán ảnh chụp trang tài liệu.",
  LEGAL_TIMEOUT: "Claude phản hồi quá lâu. Hãy thử chia nhỏ câu hỏi.",
  INVALID_INPUT: "Hãy kiểm tra lại nội dung và định dạng tệp đính kèm.",
  TOO_LARGE: "Nội dung hoặc tổng dung lượng tệp vượt quá giới hạn cho phép.",
};

type ChatAttachment = {
  id: string;
  file: File;
  kind: LegalAttachmentKind;
  previewUrl?: string;
};

type Turn = LegalReply & {
  question: string;
  searched: boolean;
  attachments?: ChatAttachment[];
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtensionLabel(name: string, kind: LegalAttachmentKind): string {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]?.toUpperCase();
  if (ext) return ext;
  if (kind === "pdf") return "PDF";
  if (kind === "docx") return "DOCX";
  if (kind === "text") return "TXT";
  if (kind === "file") return "FILE";
  return "IMG";
}

function isClaudeImage(file: File) {
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  return (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(mime);
}

async function imageFileForClaude(file: File): Promise<File> {
  if (isClaudeImage(file)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    if (bitmap.width > 8000 || bitmap.height > 8000) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return file;
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob || blob.size > MAX_IMAGE_BYTES) return file;
    const base = file.name.replace(/\.[^.]+$/, "") || "anh";
    return new File([blob], `${base}.png`, {
      type: "image/png",
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}

function extractClipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const out: File[] = [];
  const seen = new Set<string>();

  function push(raw: File | null) {
    if (!raw) return;
    const key = `${raw.name}:${raw.size}:${raw.type}:${raw.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);

    if (
      raw.type.startsWith("image/") &&
      (!raw.name || raw.name === "image.png" || raw.name === "blob")
    ) {
      const ext = raw.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
      out.push(
        new File([raw], `anh-dan-${Date.now()}-${out.length + 1}.${ext}`, {
          type: raw.type,
          lastModified: raw.lastModified || Date.now(),
        }),
      );
      return;
    }
    out.push(raw);
  }

  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file") push(item.getAsFile());
  }
  for (const file of Array.from(data.files ?? [])) {
    push(file);
  }
  return out;
}

/** Windows file copy puts paths in text/plain; that is still a file paste, not a text paste. */
function clipboardTextLooksLikeFiles(text: string, files: File[]): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
  if (!lines.length) return true;
  const names = new Set(files.map((file) => file.name.toLowerCase()));
  return lines.every((line) => {
    const base = line.split(/[\\/]/).pop()?.toLowerCase() ?? "";
    return names.has(base) || names.has(line.toLowerCase());
  });
}

function Answer({ text }: { text: string }) {
  const parts = text.split(
    /(^[ \t]*(?:[•*-]\s*)?Rủi ro (?:cao|trung bình)\s*[—–:-].*$)/gim,
  );
  return parts.map((part, index) => {
    const content = part.trim();
    if (!content) return null;
    if (index % 2 === 0) {
      return (
        <p key={index} className="whitespace-pre-wrap">
          {content}
        </p>
      );
    }
    const high = /Rủi ro cao/i.test(content);
    return (
      <div
        key={index}
        className={`flex items-start gap-2.5 rounded-lg border p-3 ${
          high
            ? "border-rose-200 bg-rose-50 text-rose-950"
            : "border-amber-200 bg-amber-50 text-amber-950"
        }`}
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>{content.replace(/^[•*-]\s*/, "")}</p>
      </div>
    );
  });
}

function Reply({ turn }: { turn: Turn }) {
  return (
    <div className="space-y-2.5 rounded-2xl rounded-tl-sm border border-wewin-border/80 bg-wewin-bg/35 px-4 py-3.5 text-sm leading-6 text-zinc-800">
      <p className="flex items-center gap-2 font-semibold text-wewin-navy">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-wewin-navy text-wewin-gold-soft">
          <Scale className="size-3.5" aria-hidden />
        </span>
        Claude
      </p>
      <Answer text={turn.answer} />
      {turn.context && (
        <details className="rounded-lg border border-wewin-border/70 bg-white px-3 py-2 text-xs leading-5 text-zinc-600">
          <summary className="cursor-pointer font-medium text-wewin-navy">
            Ngữ cảnh đã gửi · LEGAL DEPARTMENT · {turn.context.documents.length}{" "}
            tài liệu
          </summary>
          {turn.context.hasInstructions && (
            <p>Đã kèm hướng dẫn nghiệp vụ.</p>
          )}
          <ul className="list-inside list-disc">
            {turn.context.documents.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </details>
      )}
      {turn.incomplete && (
        <p className="text-xs font-medium text-amber-800">
          Phản hồi chưa hoàn tất. Hãy yêu cầu Claude tiếp tục trước khi sử dụng.
        </p>
      )}
      {turn.sources.length ? (
        <ol className="space-y-1 border-l-2 border-wewin-accent-blue/40 pl-3 text-xs leading-5">
          {turn.sources.map((source, index) => (
            <li key={source.url}>
              <a
                className="text-wewin-accent-blue underline underline-offset-2"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                [{index + 1}] {source.title}{" "}
                <ExternalLink className="inline size-3" aria-hidden />
              </a>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-zinc-500">
          {turn.searched
            ? "Không có nguồn web được trích dẫn."
            : "Chưa tra cứu web ở lượt này."}{" "}
          Cần đối chiếu hiệu lực văn bản.
        </p>
      )}
    </div>
  );
}

export default function LegalAssistant({
  ready,
  useContext,
  isActive = true,
}: {
  ready: boolean;
  useContext: boolean;
  isActive?: boolean;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingFiles, setPendingFiles] = useState<ChatAttachment[]>([]);
  const [search, setSearch] = useState(false);
  const [pending, setPending] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    name: string;
  } | null>(null);
  const [error, setError] = useState("");

  const request = useRef<AbortController | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const lastTurn = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const remaining = MAX_CONTEXT - contextSize(turns);
  const full = turns.length >= MAX_TURNS || remaining <= 0;
  const disabled = !ready || pending || full;
  const overLimit = draft.trim().length > Math.min(MAX_QUESTION, remaining);

  const sentAttachmentsCount = turns.reduce(
    (sum, t) => sum + (t.attachments?.length ?? 0),
    0,
  );
  const sentAttachmentsBytes = turns.reduce(
    (sum, t) =>
      sum + (t.attachments?.reduce((acc, item) => acc + item.file.size, 0) ?? 0),
    0,
  );
  const totalAttachmentCount = sentAttachmentsCount + pendingFiles.length;
  const totalAttachmentBytes =
    sentAttachmentsBytes +
    pendingFiles.reduce((acc, item) => acc + item.file.size, 0);

  const revokeUrl = useCallback((url?: string) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    previewUrlsRef.current.delete(url);
  }, []);

  const revokeAllUrls = useCallback(() => {
    for (const url of previewUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    previewUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      request.current?.abort();
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  useEffect(() => {
    const area = log.current;
    if (area) {
      area.scrollTop = pending
        ? area.scrollHeight
        : (lastTurn.current?.offsetTop ?? 0);
    }
  }, [pending, turns]);

  const attachFiles = useCallback(
    (incoming: FileList | File[]) => {
      const incomingList = Array.from(incoming);
      if (!incomingList.length || disabled) return;

      let nextCount = totalAttachmentCount;
      let nextBytes = totalAttachmentBytes;
      let nextError = "";
      const added: ChatAttachment[] = [];

      for (const file of incomingList) {
        const kind = classifyLegalFile(file);
        if (file.size <= 0) {
          nextError ||= `Tệp "${file.name}" đang trống.`;
          continue;
        }
        const sizeLimit =
          kind === "image" && isClaudeImage(file) ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
        if (file.size > sizeLimit) {
          nextError ||= `Tệp "${file.name}" vượt quá ${formatBytes(sizeLimit)}.`;
          continue;
        }
        if (nextCount >= MAX_ATTACHMENTS) {
          nextError ||= `Chỉ đính kèm tối đa ${MAX_ATTACHMENTS} tệp trong một cuộc trò chuyện.`;
          break;
        }
        if (nextBytes + file.size > MAX_TOTAL_FILE_BYTES) {
          nextError ||= `Tổng dung lượng tệp đính kèm không được vượt quá ${formatBytes(MAX_TOTAL_FILE_BYTES)}.`;
          continue;
        }
        let previewUrl: string | undefined;
        if (kind === "image") {
          previewUrl = URL.createObjectURL(file);
          previewUrlsRef.current.add(previewUrl);
        }
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          kind,
          previewUrl,
        });
        nextCount += 1;
        nextBytes += file.size;
      }

      if (added.length) {
        setPendingFiles((prev) => [...prev, ...added]);
        input.current?.focus();
      }
      setError(nextError);
    },
    [disabled, pendingFiles, totalAttachmentBytes, totalAttachmentCount],
  );

  // Paste images/files from clipboard anywhere while this legal chat tab is active.
  useEffect(() => {
    if (!isActive) return;
    function onDocumentPaste(e: ClipboardEvent) {
      if (disabled || !sectionRef.current) return;
      const target = e.target as Node | null;
      const insideSection = !!target && sectionRef.current.contains(target);
      const onPageBody =
        target === document.body || target === document.documentElement;
      if (!insideSection && !onPageBody) return;

      const files = extractClipboardFiles(e.clipboardData);
      if (!files.length) return;

      const plainText = e.clipboardData?.getData("text/plain") ?? "";
      // Preserve normal text paste when copying multi-word text (e.g. Word/Excel cells) into the textarea.
      // A multi-file copy also carries paths or names; attach every file instead of inserting that text.
      if (
        target === input.current &&
        plainText.trim().length > 0 &&
        !clipboardTextLooksLikeFiles(plainText, files)
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      attachFiles(files);
    }

    document.addEventListener("paste", onDocumentPaste);
    return () => document.removeEventListener("paste", onDocumentPaste);
  }, [attachFiles, disabled, isActive]);

  useEffect(() => {
    if (!previewImage) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setPreviewImage(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage]);

  function clearChat() {
    if (
      (turns.length || draft || pendingFiles.length) &&
      !window.confirm(
        "Xóa cuộc trò chuyện và tệp đính kèm khỏi trang này?",
      )
    ) {
      return;
    }
    request.current?.abort();
    request.current = null;
    revokeAllUrls();
    setTurns([]);
    setDraft("");
    setPendingFiles([]);
    setPreviewImage(null);
    setSearch(false);
    setError("");
    setPending(false);
  }

  function removePendingFile(id: string) {
    if (pending) return;
    setPendingFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) revokeUrl(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
    setError("");
  }

  function onDragEnter(e: React.DragEvent) {
    if (disabled) return;
    if (!Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
    dragDepth.current += 1;
    setIsDragging(true);
  }

  function onDragOver(e: React.DragEvent) {
    if (disabled) return;
    if (!Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragging(false);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    if (disabled) return;
    if (e.dataTransfer.files?.length) {
      attachFiles(e.dataTransfer.files);
    }
  }

  async function send() {
    const question = draft.trim();
    if (disabled || !question || overLimit || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setPending(true);
    try {
      const allAttachments = [
        ...turns.flatMap((t, turnIndex) =>
          (t.attachments ?? []).map((item) => ({
            turn: turnIndex,
            file: item.file,
          })),
        ),
        ...pendingFiles.map((item) => ({
          turn: turns.length,
          file: item.file,
        })),
      ];

      for (const item of allAttachments) {
        if (classifyLegalFile(item.file) === "image") {
          item.file = await imageFileForClaude(item.file);
        }
      }

      const formData = new FormData();
      formData.append(
        "payload",
        JSON.stringify({
          question,
          search,
          history: turns.map(({ question: q, answer }) => ({
            question: q,
            answer,
          })),
          attachmentMeta: allAttachments.map(({ turn, file }) => ({
            turn,
            name: file.name,
            mimeType: file.type || undefined,
          })),
        }),
      );
      for (const { file } of allAttachments) {
        formData.append("files", file, file.name);
      }

      const response = await fetch("/api/contracts/legal", {
        method: "POST",
        signal: controller.signal,
        body: formData,
      });
      if (response.status === 413) {
        setError(errors.TOO_LARGE);
        return;
      }
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(
          response.status === 429
            ? `Đã đạt giới hạn sử dụng. Vui lòng thử lại sau ${
                Math.ceil(Number(response.headers.get("Retry-After")) / 60) || 1
              } phút.`
            : (errors[data.code] ??
                "Claude tạm thời không phản hồi. Vui lòng thử lại."),
        );
        return;
      }
      setTurns([
        ...turns,
        {
          question,
          searched: search,
          attachments: pendingFiles.length ? pendingFiles : undefined,
          answer: data.answer,
          sources: data.sources,
          incomplete: data.incomplete,
          context: data.context,
        },
      ]);
      setDraft("");
      setPendingFiles([]);
    } catch {
      if (!controller.signal.aborted) {
        setError(
          "Không gửi được câu hỏi. Hãy kiểm tra kết nối và tệp đính kèm rồi thử lại.",
        );
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  return (
    <section
      ref={sectionRef}
      aria-label="Trợ lý pháp lý"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative flex h-[calc(100dvh-12.5rem)] min-h-[540px] flex-col overflow-hidden rounded-xl border border-wewin-border bg-white shadow-sm"
    >
      <header className="flex items-center justify-between gap-2 border-b border-wewin-border bg-gradient-to-r from-wewin-bg/90 via-white to-wewin-accent-blue-bg/35 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-wewin-navy text-wewin-gold-soft shadow-xs">
            <Scale className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-wewin-navy">
              Trợ lý pháp lý
            </h2>
            <p className="truncate text-xs text-zinc-500">
              {useContext ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-wewin-navy">
                  <span
                    className="inline-block size-1.5 rounded-full bg-wewin-gold"
                    aria-hidden
                  />
                  Claude · LEGAL DEPARTMENT
                </span>
              ) : (
                "Claude · Chưa kết nối tài liệu nội bộ"
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={clearChat}
          disabled={!turns.length && !draft && !pendingFiles.length && !error}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-wewin-border bg-white px-3 py-2 text-xs font-semibold text-wewin-navy transition hover:bg-wewin-bg disabled:opacity-50"
        >
          <MessageSquarePlus className="size-4" aria-hidden /> Chat mới
        </button>
      </header>

      <div
        ref={log}
        role="log"
        aria-label="Cuộc trò chuyện"
        className="relative flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6"
      >
        {!turns.length && !pending ? (
          <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center py-6 text-center">
            <span className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl bg-wewin-navy text-wewin-gold-soft shadow-sm">
              <Scale className="size-5" aria-hidden />
            </span>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-wewin-gold">
              WeWIN · Pháp lý & Hợp đồng
            </p>
            <h3 className="mt-1.5 text-xl font-bold tracking-tight text-wewin-navy sm:text-2xl">
              Bạn cần tư vấn vấn đề pháp lý nào?
            </h3>
            <p className="mx-auto mt-2 max-w-lg text-sm text-zinc-600">
              Mô tả tình huống hoặc gửi tài liệu. Claude sẽ chủ động tìm lỗ hổng
              và cảnh báo rủi ro cho WeWIN, kể cả những điểm bạn chưa hỏi.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5 md:grid-cols-4">
              {suggestions.map(({ Icon, title, prompt }) => (
                <button
                  key={title}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setDraft(prompt);
                    input.current?.focus();
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl border border-wewin-border bg-wewin-bg/45 p-3 text-sm font-semibold text-wewin-navy transition enabled:hover:border-wewin-accent-blue enabled:hover:bg-wewin-accent-blue-bg/70 disabled:opacity-60 sm:flex-col sm:py-4"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-wewin-accent-blue-bg text-wewin-navy">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  {title}
                </button>
              ))}
            </div>
            <p className="mx-auto mt-4 inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-wewin-border/80 bg-wewin-bg/60 px-3.5 py-1.5 text-xs text-zinc-600">
              <Upload className="size-3.5 text-wewin-accent-blue" aria-hidden />
              Kéo thả hoặc nhấn <kbd className="rounded border border-wewin-border bg-white px-1 font-sans text-[11px] font-semibold text-wewin-navy">Ctrl+V</kbd> để dán mọi loại tệp trực tiếp vào khung chat
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-5 py-5 [overflow-wrap:anywhere]">
            {turns.map((turn, i) => (
              <div
                className="space-y-3"
                key={i}
                ref={i === turns.length - 1 ? lastTurn : undefined}
              >
                <div className="ml-auto w-fit max-w-[88%] space-y-2 rounded-2xl rounded-br-sm bg-wewin-navy px-4 py-3 text-sm leading-6 text-white shadow-sm">
                  {turn.attachments?.length ? (
                    <div className="flex flex-wrap gap-2">
                      {turn.attachments.map((att) =>
                        att.kind === "image" && att.previewUrl ? (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() =>
                              setPreviewImage({
                                url: att.previewUrl!,
                                name: "Ảnh đính kèm",
                              })
                            }
                            className="group relative overflow-hidden rounded-lg border border-white/20 bg-white/10"
                            title="Xem ảnh"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={att.previewUrl}
                              alt="Ảnh đính kèm"
                              className="h-24 max-w-[180px] object-contain transition group-hover:scale-105"
                            />
                          </button>
                        ) : (
                          <span
                            key={att.id}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-medium text-white"
                          >
                            <FileText className="size-3.5 shrink-0 text-wewin-gold-soft" aria-hidden />
                            <span className="truncate">{att.file.name}</span>
                            <span className="shrink-0 text-[10px] text-white/75">
                              {formatBytes(att.file.size)}
                            </span>
                          </span>
                        ),
                      )}
                    </div>
                  ) : null}
                  <p className="whitespace-pre-wrap">{turn.question}</p>
                </div>
                <Reply turn={turn} />
              </div>
            ))}
            {pending && (
              <p
                role="status"
                className="flex items-center gap-2 text-sm text-zinc-600"
              >
                <LoaderCircle
                  className="size-4 text-wewin-navy motion-safe:animate-spin"
                  aria-hidden
                />
                {search
                  ? "Claude đang phân tích và tra cứu…"
                  : "Claude đang phân tích…"}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="mx-auto w-full max-w-3xl px-3 pb-3 pt-2 sm:px-4 sm:pb-4">
        {(!ready || error || full || overLimit) && (
          <p
            role="alert"
            className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 sm:text-sm"
          >
            {!ready
              ? errors.LEGAL_UNCONFIGURED
              : full
                ? "Cuộc trò chuyện đã đạt giới hạn. Chọn Chat mới để tiếp tục."
                : overLimit
                  ? `Vui lòng rút ngắn câu hỏi còn tối đa ${Math.min(MAX_QUESTION, remaining)} ký tự.`
                  : error}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          className="rounded-2xl border border-wewin-border bg-white p-3 shadow-sm transition focus-within:border-wewin-navy focus-within:ring-2 focus-within:ring-wewin-accent-blue/20"
        >
          {pendingFiles.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {pendingFiles.map((item) =>
                item.kind === "image" && item.previewUrl ? (
                  <div key={item.id} className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewImage({
                          url: item.previewUrl!,
                          name: "Ảnh đính kèm",
                        })
                      }
                      className="block overflow-hidden rounded-xl border border-wewin-border bg-white"
                      title="Xem ảnh"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt="Ảnh đính kèm"
                        className="h-24 max-w-[180px] object-contain"
                      />
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => removePendingFile(item.id)}
                      aria-label="Bỏ ảnh đính kèm"
                      className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full border border-wewin-border bg-white text-zinc-500 shadow-sm hover:text-wewin-navy disabled:opacity-50"
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  </div>
                ) : (
                  <div
                    key={item.id}
                    className="group relative flex max-w-full items-center gap-2 rounded-xl border border-wewin-border bg-wewin-bg/70 p-1.5 pr-2 text-xs text-wewin-navy"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-wewin-accent-blue-bg text-[10px] font-bold text-wewin-navy">
                      {/\.(csv|xlsx|xls)$/i.test(item.file.name) ? (
                        <FileSpreadsheet className="size-4" aria-hidden />
                      ) : (
                        fileExtensionLabel(item.file.name, item.kind)
                      )}
                    </span>
                    <div className="min-w-0 max-w-[160px]">
                      <p className="truncate font-semibold">{item.file.name}</p>
                      <p className="text-[11px] text-zinc-500">
                        {formatBytes(item.file.size)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => removePendingFile(item.id)}
                      aria-label={`Bỏ tệp ${item.file.name}`}
                      className="grid size-6 shrink-0 place-items-center rounded-full text-zinc-500 hover:bg-white hover:text-wewin-navy disabled:opacity-50"
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  </div>
                ),
              )}
            </div>
          )}

          <textarea
            rows={2}
            ref={input}
            aria-label="Câu hỏi về luật và hợp đồng"
            disabled={disabled}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error === errors.LEGAL_OUT_OF_SCOPE) setError("");
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                !e.repeat
              ) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Đặt câu hỏi pháp luật, dán điều khoản, kéo thả hoặc Ctrl+V mọi loại tệp vào đây…"
            className="block max-h-48 min-h-12 w-full resize-y bg-transparent text-sm leading-6 text-zinc-900 placeholder:text-zinc-400 outline-none disabled:bg-white"
          />

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              hidden
              multiple
              type="file"
              ref={picker}
              onChange={(e) => {
                if (e.target.files?.length) attachFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {totalAttachmentCount < MAX_ATTACHMENTS && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => picker.current?.click()}
                title="Đính kèm mọi loại tệp"
                aria-label="Đính kèm tệp"
                className="inline-flex items-center gap-1.5 rounded-lg border border-wewin-border bg-wewin-bg/50 px-2.5 py-2 text-xs font-medium text-wewin-navy transition hover:bg-wewin-accent-blue-bg/60 disabled:opacity-50"
              >
                <Paperclip className="size-4" aria-hidden />
                <span>Đính kèm</span>
                {totalAttachmentCount > 0 ? (
                  <span className="rounded-full bg-wewin-navy px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {totalAttachmentCount}/{MAX_ATTACHMENTS}
                  </span>
                ) : null}
              </button>
            )}

            <button
              type="button"
              disabled={disabled}
              aria-pressed={search}
              onClick={() => setSearch(!search)}
              title="Cho phép Claude tra cứu trên các trang cơ quan nhà nước Việt Nam"
              className="inline-flex items-center gap-1.5 rounded-lg border border-wewin-border px-2.5 py-2 text-xs font-medium text-zinc-600 transition hover:bg-wewin-bg aria-pressed:border-wewin-accent-blue aria-pressed:bg-wewin-accent-blue-bg aria-pressed:text-wewin-navy disabled:opacity-50"
            >
              <Globe className="size-4" aria-hidden /> Tra cứu web{" "}
              {search && "· Bật"}
            </button>

            {pending ? (
              <button
                type="button"
                onClick={() => request.current?.abort()}
                className="ml-auto grid size-9 place-items-center rounded-full bg-wewin-navy text-white transition hover:bg-wewin-navy-hover"
                aria-label="Dừng trả lời"
              >
                <Square className="size-4" fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={disabled || !draft.trim() || overLimit}
                aria-label="Gửi câu hỏi"
                title="Gửi (Enter) · Xuống dòng (Shift + Enter)"
                className="ml-auto grid size-9 place-items-center rounded-full bg-wewin-navy text-white transition hover:bg-wewin-navy-hover disabled:bg-zinc-300"
              >
                <ArrowUp className="size-5" />
              </button>
            )}
          </div>
        </form>

        <p className="mt-2 text-center text-[11px] leading-4.5 text-zinc-500">
          Mỗi lượt gửi lại hội thoại
          {useContext ? ", ngữ cảnh LEGAL DEPARTMENT" : ""} và tệp cho Anthropic.
          Hãy ẩn dữ liệu nhạy cảm trước khi gửi. Panel không lưu lịch sử khi tải
          lại trang; câu trả lời chỉ để tham khảo.
        </p>
      </div>

      {isDragging && (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-wewin-accent-blue bg-wewin-accent-blue-bg/92 p-6 text-center backdrop-blur-[2px]">
          <span className="grid size-12 place-items-center rounded-2xl bg-wewin-navy text-wewin-gold-soft shadow-sm">
            <Upload className="size-6" aria-hidden />
          </span>
          <p className="text-base font-bold text-wewin-navy">
            Thả tệp vào đây để đính kèm
          </p>
          <p className="max-w-md text-xs text-zinc-600">
            Nhận mọi loại tệp · Dán lại cùng một ảnh được nhiều lần · Tối đa{" "}
            {MAX_ATTACHMENTS} tệp (ảnh tối đa {formatBytes(MAX_IMAGE_BYTES)}, tệp khác tối đa {formatBytes(MAX_FILE_BYTES)}, tổng{" "}
            {formatBytes(MAX_TOTAL_FILE_BYTES)})
          </p>
        </div>
      )}

      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Xem trước ${previewImage.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-wewin-navy/75 p-4 backdrop-blur-xs"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-h-[90dvh] max-w-4xl overflow-hidden rounded-2xl border border-white/20 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-wewin-border px-4 py-2.5">
              <p className="truncate text-sm font-semibold text-wewin-navy">
                {previewImage.name}
              </p>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                aria-label="Đóng xem trước"
                className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-wewin-bg hover:text-wewin-navy"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="max-h-[calc(90dvh-3.25rem)] overflow-auto bg-zinc-950/5 p-3">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="mx-auto max-h-[80dvh] max-w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
