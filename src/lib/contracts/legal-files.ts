import "server-only";
import { inflateRawSync } from "node:zlib";
import { imageSize } from "image-size";
import { readXlsxWorkbook } from "@/server/academic/xlsx-reader";
import {
  DOCX_MIME_TYPE,
  MAX_DOC_TEXT_CHARS,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_EDGE,
} from "./legal";

const MAX_ZIP_ENTRIES = 512;
const MAX_ENTRY_UNCOMPRESSED = 6 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED = 12 * 1024 * 1024;

export type ParsedLegalAttachment =
  | {
      kind: "image";
      mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
      data: string;
      sizeBytes: number;
      name?: string;
    }
  | {
      kind: "document";
      mediaType: "application/pdf";
      data: string;
      sizeBytes: number;
      name?: string;
    }
  | {
      kind: "text";
      text: string;
      sizeBytes: number;
      name: string;
    };

export class LegalFileError extends Error {
  constructor(
    public readonly code: "INVALID_INPUT" | "TOO_LARGE" | "LEGAL_EMPTY_DOCUMENT",
    message: string,
  ) {
    super(message);
  }
}

function decodeXmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (_, entity: string) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const cp = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
      }
      if (entity.startsWith("#")) {
        const cp = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
      }
      return "";
    },
  );
}

function extractWordXmlText(xml: string): string {
  const withStructure = xml
    .replace(/<w:tab\b[^>]*\/>/gi, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, "\n")
    .replace(/<\/w:tc>/gi, " | ")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeXmlEntities(withStructure)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readZipXmlParts(
  buf: Buffer,
  keep: (name: string) => boolean = (name) =>
    name === "word/document.xml" ||
    /^word\/(?:header|footer)\d*\.xml$/i.test(name) ||
    name === "word/footnotes.xml" ||
    name === "word/endnotes.xml",
): Map<string, string> {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new LegalFileError("INVALID_INPUT", "Invalid DOCX archive");
  }
  const minOffset = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new LegalFileError("INVALID_INPUT", "Invalid DOCX archive");
  }

  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new LegalFileError("INVALID_INPUT", "Too many DOCX entries");
  }

  const xmlEntries = new Map<string, string>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pos = cdOffset;
  let totalSize = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new LegalFileError("INVALID_INPUT", "Invalid DOCX directory");
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > buf.length) {
      throw new LegalFileError("INVALID_INPUT", "Invalid DOCX entry name");
    }
    const name = buf
      .toString("utf8", pos + 46, pos + 46 + nameLen)
      .replace(/^\/+/, "");
    pos += 46 + nameLen + extraLen + commentLen;

    if (!keep(name)) continue;

    if (uncompSize > MAX_ENTRY_UNCOMPRESSED) {
      throw new LegalFileError("TOO_LARGE", "DOCX XML entry too large");
    }
    totalSize += uncompSize;
    if (totalSize > MAX_TOTAL_UNCOMPRESSED) {
      throw new LegalFileError("TOO_LARGE", "DOCX archive too large");
    }
    if (
      localOffset + 30 > buf.length ||
      buf.readUInt32LE(localOffset) !== 0x04034b50
    ) {
      throw new LegalFileError("INVALID_INPUT", "Invalid DOCX local header");
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) {
      throw new LegalFileError("INVALID_INPUT", "Truncated DOCX entry");
    }
    const slice = buf.subarray(dataStart, dataStart + compSize);

    let raw: Buffer;
    if (method === 0) {
      raw = slice;
    } else if (method === 8) {
      try {
        raw = inflateRawSync(slice, {
          maxOutputLength: MAX_ENTRY_UNCOMPRESSED,
        });
      } catch {
        throw new LegalFileError("INVALID_INPUT", "Corrupt DOCX stream");
      }
    } else {
      throw new LegalFileError("INVALID_INPUT", "Unsupported DOCX compression");
    }

    try {
      xmlEntries.set(name, decoder.decode(raw));
    } catch {
      throw new LegalFileError("INVALID_INPUT", "Invalid UTF-8 in DOCX");
    }
  }
  return xmlEntries;
}

export function extractDocxText(bytes: Buffer): string {
  const xmlParts = readZipXmlParts(bytes);
  const bodyXml = xmlParts.get("word/document.xml");
  if (!bodyXml) {
    throw new LegalFileError("INVALID_INPUT", "Missing word/document.xml");
  }

  const orderedNames = [
    ...[...xmlParts.keys()]
      .filter((k) => /^word\/header\d*\.xml$/i.test(k))
      .sort(),
    "word/document.xml",
    "word/footnotes.xml",
    "word/endnotes.xml",
    ...[...xmlParts.keys()]
      .filter((k) => /^word\/footer\d*\.xml$/i.test(k))
      .sort(),
  ];

  const sections: string[] = [];
  for (const key of orderedNames) {
    const xml = xmlParts.get(key);
    if (!xml) continue;
    const text = extractWordXmlText(xml);
    if (text) sections.push(text);
  }

  const combined = sections.join("\n\n").trim();
  if (!combined) {
    throw new LegalFileError(
      "LEGAL_EMPTY_DOCUMENT",
      "DOCX has no extractable text",
    );
  }
  if (combined.length > MAX_DOC_TEXT_CHARS) {
    throw new LegalFileError("TOO_LARGE", "DOCX text exceeds limit");
  }
  return combined;
}

function detectBinaryMediaType(bytes: Buffer) {
  if (bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    return "application/pdf" as const;
  }
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return "image/png" as const;
  }
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) {
    return "image/jpeg" as const;
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).equals(Buffer.from("RIFF")) &&
    bytes.subarray(8, 12).equals(Buffer.from("WEBP"))
  ) {
    return "image/webp" as const;
  }
  if (
    bytes.length >= 6 &&
    (bytes.subarray(0, 6).equals(Buffer.from("GIF87a")) ||
      bytes.subarray(0, 6).equals(Buffer.from("GIF89a")))
  ) {
    return "image/gif" as const;
  }
  return null;
}

export function sanitizeAttachmentName(name?: string): string | undefined {
  if (!name) return undefined;
  const cleaned = name
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, "_")
    .trim()
    .slice(0, 160);
  return cleaned || undefined;
}

export function parseLegalAttachmentBytes(
  bytes: Buffer,
  opts: {
    name?: string;
    mimeType?: string;
    allowText?: boolean;
    base64?: string;
  } = {},
): ParsedLegalAttachment {
  if (!bytes.length) {
    throw new LegalFileError("INVALID_INPUT", "Empty attachment");
  }
  if (bytes.length > MAX_FILE_BYTES) {
    throw new LegalFileError("TOO_LARGE", "Attachment exceeds max size");
  }

  const safeName = sanitizeAttachmentName(opts.name);
  const binaryType = detectBinaryMediaType(bytes);
  if (binaryType === "application/pdf") {
    return {
      kind: "document",
      mediaType: binaryType,
      data: opts.base64 ?? bytes.toString("base64"),
      sizeBytes: bytes.length,
      name: safeName,
    };
  }
  if (binaryType) {
    if (bytes.length > MAX_IMAGE_BYTES) {
      throw new LegalFileError("TOO_LARGE", "Image exceeds Claude base64 size");
    }
    try {
      const dimensions = imageSize(bytes);
      if (
        (dimensions.width ?? 0) > MAX_IMAGE_EDGE ||
        (dimensions.height ?? 0) > MAX_IMAGE_EDGE
      ) {
        throw new LegalFileError(
          "INVALID_INPUT",
          "Image dimensions exceed Claude limit",
        );
      }
    } catch (err) {
      if (err instanceof LegalFileError) throw err;
    }
    return {
      kind: "image",
      mediaType: binaryType,
      data: opts.base64 ?? bytes.toString("base64"),
      sizeBytes: bytes.length,
      name: safeName,
    };
  }

  const mime = (opts.mimeType || "").split(";")[0].trim().toLowerCase();
  const ext = safeName?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  const isZip = bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

  if (isZip && (mime === DOCX_MIME_TYPE || ext === "docx")) {
    const text = extractDocxText(bytes);
    return {
      kind: "text",
      text,
      sizeBytes: bytes.length,
      name: safeName || "document.docx",
    };
  }

  if (opts.allowText && isZip && (ext === "xlsx" || mime.includes("spreadsheetml"))) {
    const text = extractXlsxText(bytes);
    return textAttachment(text, bytes.length, safeName || "workbook.xlsx");
  }

  if (
    opts.allowText &&
    isZip &&
    (ext === "pptx" || mime.includes("presentationml"))
  ) {
    const text = extractPptxText(bytes);
    return textAttachment(text, bytes.length, safeName || "slides.pptx");
  }

  if (opts.allowText) {
    const readable = readUtf8Text(bytes);
    if (readable) return textAttachment(readable, bytes.length, safeName || "document.txt");
    return textAttachment(
      binaryAttachmentNote(safeName || "tep-dinh-kem", mime, bytes.length),
      bytes.length,
      safeName || "tep-dinh-kem",
    );
  }

  throw new LegalFileError("INVALID_INPUT", "Invalid attachment");
}

function textAttachment(
  text: string,
  sizeBytes: number,
  name: string,
): ParsedLegalAttachment {
  if (text.length > MAX_DOC_TEXT_CHARS) {
    throw new LegalFileError("TOO_LARGE", "Text file exceeds char limit");
  }
  return { kind: "text", text, sizeBytes, name };
}

function readUtf8Text(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  let controls = 0;
  for (const char of decoded) {
    const code = char.charCodeAt(0);
    if (code === 9 || code === 10 || code === 13) continue;
    if (code < 32) controls += 1;
  }
  if (decoded.length > 0 && controls / decoded.length > 0.01) return null;
  const text = decoded.replace(/\r\n?/g, "\n").trim();
  return text || null;
}

function binaryAttachmentNote(name: string, mime: string, sizeBytes: number) {
  return [
    `Tệp đính kèm: ${name}`,
    `Loại: ${mime || "không rõ"}`,
    `Dung lượng: ${sizeBytes} byte`,
    "Không trích được văn bản, bảng tính, trang chiếu, PDF hoặc ảnh mà Claude đọc trực tiếp từ định dạng này.",
  ].join("\n");
}

function extractXlsxText(bytes: Buffer): string {
  try {
    const sheets = readXlsxWorkbook(bytes);
    const text = sheets
      .filter((sheet) => !sheet.hidden)
      .map((sheet) => {
        const rows = sheet.rows
          .map((row) => row.map((cell) => cell.trim()).filter(Boolean).join(" | "))
          .filter(Boolean);
        return rows.length ? `${sheet.name}\n${rows.join("\n")}` : "";
      })
      .filter(Boolean)
      .join("\n\n")
      .trim();
    if (!text) {
      throw new LegalFileError("LEGAL_EMPTY_DOCUMENT", "XLSX has no extractable text");
    }
    return text;
  } catch (err) {
    if (err instanceof LegalFileError) throw err;
    throw new LegalFileError("INVALID_INPUT", "Invalid XLSX");
  }
}

function extractPptxText(bytes: Buffer): string {
  const parts = readZipXmlParts(bytes, (name) =>
    /^ppt\/(?:slides\/slide|notesSlides\/notesSlide)\d+\.xml$/i.test(name),
  );
  const text = [...parts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([, xml]) =>
      xml
        .replace(/<a:tab\b[^>]*\/>/gi, "\t")
        .replace(/<\/a:p>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/\r\n?/g, "\n")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n")
    .trim();
  if (!text) {
    throw new LegalFileError("LEGAL_EMPTY_DOCUMENT", "PPTX has no extractable text");
  }
  return text;
}
