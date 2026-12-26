export const MAX_QUESTION = 16_000;
export const MAX_CONTEXT = 60_000;
export const MAX_TURNS = 12;
/** Claude API rejects an image whose base64 payload exceeds 10 MiB. */
export const MAX_IMAGE_BASE64_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_BYTES = Math.floor((MAX_IMAGE_BASE64_BYTES * 3) / 4);
export const MAX_IMAGE_EDGE = 8_000;
/** PDF and extracted documents. Claude's request cap is 128 MB; this keeps one upload practical. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_FILE_BYTES = 20 * 1024 * 1024;
/** claude.ai allows 20 files in one message; the panel resends the whole conversation each turn. */
export const MAX_ATTACHMENTS = 20;
export const MAX_DOC_TEXT_CHARS = 80_000;
export const MAX_REQUEST_BODY_BYTES =
  Math.ceil((MAX_TOTAL_FILE_BYTES * 4) / 3) + MAX_CONTEXT * 6 + 64 * 1024;

export const ACCEPTED_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export const ACCEPTED_TEXT_TYPES = [
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "text/csv",
  "application/csv",
] as const;

export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const ACCEPTED_FILES = [
  ...ACCEPTED_IMAGE_TYPES,
  "application/pdf",
  DOCX_MIME_TYPE,
  ...ACCEPTED_TEXT_TYPES,
  ".pdf",
  ".docx",
  ".txt",
  ".md",
  ".csv",
];

export type LegalAttachmentKind = "image" | "pdf" | "docx" | "text" | "file";

const IMAGE_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "tif",
  "tiff",
  "svg",
  "heic",
  "heif",
  "avif",
  "ico",
];

export function classifyLegalFile(file: {
  name?: string;
  type?: string;
}): LegalAttachmentKind {
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  const ext = file.name?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  const looseMime = !mime || mime === "application/octet-stream";

  if (
    mime.startsWith("image/") ||
    (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(mime) ||
    (looseMime && IMAGE_EXTENSIONS.includes(ext))
  ) {
    return "image";
  }
  if (mime === "application/pdf" || (looseMime && ext === "pdf")) return "pdf";
  if (mime === DOCX_MIME_TYPE || ext === "docx") return "docx";
  if (
    (ACCEPTED_TEXT_TYPES as readonly string[]).includes(mime) ||
    mime.startsWith("text/") ||
    ["txt", "md", "csv", "json", "xml", "html", "htm", "rtf", "log"].includes(ext)
  ) {
    return "text";
  }
  return "file";
}

export type LegalTurn = { question: string; answer: string };
export type LegalReply = {
  answer: string;
  context?: { documents: string[]; hasInstructions: boolean };
  sources: { title: string; url: string }[];
  incomplete: boolean;
};

export function contextSize(history: LegalTurn[]) {
  return history.reduce(
    (size, turn) => size + turn.question.length + turn.answer.length,
    0,
  );
}
