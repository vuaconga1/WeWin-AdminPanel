import { inflateRawSync } from "node:zlib";

export type XlsxSheet = {
  name: string;
  hidden: boolean;
  /** 0-indexed rows; each row is sparse-filled up to its rightmost non-empty cell. */
  rows: string[][];
  /** Optional cell hyperlinks keyed by "rowIndex:colIndex" (0-based). */
  links: Record<string, string>;
};

const MAX_TOTAL_UNCOMPRESSED = 24 * 1024 * 1024;
const MAX_ENTRY_UNCOMPRESSED = 10 * 1024 * 1024;

const BUILTIN_DATE_FMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity: string) => {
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
  });
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

/** Extract ZIP entries via Central Directory (supports data-descriptor files from Google Sheets). */
function unzipEntries(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error("INVALID_XLSX_ARCHIVE");
  }
  // Locate End of Central Directory (EOCD) signature 0x06054b50 within last 65KB.
  const minOffset = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("INVALID_XLSX_ARCHIVE");

  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, Buffer>();
  let pos = cdOffset;
  let totalSize = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("INVALID_XLSX_ARCHIVE");
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen).replace(/^\/+/, "");
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue;
    if (uncompSize > MAX_ENTRY_UNCOMPRESSED) throw new Error("XLSX_ENTRY_TOO_LARGE");
    totalSize += uncompSize;
    if (totalSize > MAX_TOTAL_UNCOMPRESSED) throw new Error("XLSX_TOO_LARGE");

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error("INVALID_XLSX_ARCHIVE");
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const slice = buf.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      entries.set(name, slice);
    } else if (method === 8) {
      const inflated = inflateRawSync(slice, { maxOutputLength: MAX_ENTRY_UNCOMPRESSED });
      entries.set(name, inflated);
    } else {
      throw new Error("UNSUPPORTED_ZIP_METHOD");
    }
  }
  return entries;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    const inner = m[1];
    let text = "";
    let tm: RegExpExecArray | null;
    tRe.lastIndex = 0;
    while ((tm = tRe.exec(inner))) {
      text += decodeXmlEntities(tm[1]);
    }
    out.push(text);
  }
  return out;
}

function isDateFormatCode(code: string): boolean {
  // Strip quoted literals, escaped chars, and bracketed locale/color tokens.
  const cleaned = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, "")
    .toLowerCase();
  return /[dy]/.test(cleaned) || (/m/.test(cleaned) && /[dmyh]/.test(cleaned));
}

function parseDateStyleIndices(stylesXml?: string): Set<number> {
  const dateStyles = new Set<number>();
  if (!stylesXml) return dateStyles;

  const customDateFmts = new Set<number>();
  const numFmtRe = /<numFmt\b([^>]*?)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = numFmtRe.exec(stylesXml))) {
    const attrs = parseAttrs(m[1]);
    const id = Number(attrs.numFmtId);
    const code = attrs.formatCode || "";
    if (Number.isFinite(id) && isDateFormatCode(code)) {
      customDateFmts.add(id);
    }
  }

  const cellXfsMatch = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!cellXfsMatch) return dateStyles;
  const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
  let idx = 0;
  while ((m = xfRe.exec(cellXfsMatch[1]))) {
    const attrs = parseAttrs(m[1]);
    const numFmtId = Number(attrs.numFmtId);
    if (BUILTIN_DATE_FMT_IDS.has(numFmtId) || customDateFmts.has(numFmtId)) {
      dateStyles.add(idx);
    }
    idx++;
  }
  return dateStyles;
}

function parseRelationships(xml?: string): Map<string, string> {
  const rels = new Map<string, string>();
  if (!xml) return rels;
  const re = /<Relationship\b([^>]*?)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (attrs.Id && attrs.Target) {
      rels.set(attrs.Id, attrs.Target);
    }
  }
  return rels;
}

function colLettersToIndex(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n - 1;
}

function cellRefToCoords(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.toUpperCase());
  if (!m) return null;
  return { row: Number(m[2]) - 1, col: colLettersToIndex(m[1]) };
}

/** Convert Excel 1900-epoch serial number to YYYY-MM-DD (ignoring bogus pre-2000 values). */
export function excelSerialToIsoDate(serial: number): string {
  if (!Number.isFinite(serial) || serial < 1) return "";
  // Excel treats 1900 as leap year; 1899-12-30 UTC aligns all dates >= 1900-03-01.
  const wholeDays = Math.floor(serial);
  const ms = Date.UTC(1899, 11, 30) + wholeDays * 86_400_000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function parseWorksheet(
  xml: string,
  sharedStrings: string[],
  dateStyles: Set<number>,
  sheetRels: Map<string, string>,
): { rows: string[][]; links: Record<string, string> } {
  const rows: string[][] = [];
  const links: Record<string, string> = {};

  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let rm: RegExpExecArray | null;

  while ((rm = rowRe.exec(xml))) {
    const rowAttrs = parseAttrs(rm[1]);
    const rowIdx = rowAttrs.r ? Number(rowAttrs.r) - 1 : rows.length;
    if (!Number.isFinite(rowIdx) || rowIdx < 0) continue;

    let currentRow = rows[rowIdx];
    if (!currentRow) {
      currentRow = [];
      rows[rowIdx] = currentRow;
    }

    let cm: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    let fallbackCol = 0;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = parseAttrs(cm[1]);
      const inner = cm[2] || "";
      const coords = attrs.r ? cellRefToCoords(attrs.r) : null;
      const colIdx = coords ? coords.col : fallbackCol;
      fallbackCol = colIdx + 1;

      const type = attrs.t || "";
      let value = "";
      if (type === "s") {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
        const idx = vm ? Number(vm[1]) : -1;
        value = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
      } else if (type === "inlineStr") {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(inner))) value += decodeXmlEntities(tm[1]);
      } else if (type === "str") {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
        value = vm ? decodeXmlEntities(vm[1]) : "";
      } else if (type === "b") {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
        value = vm?.[1] === "1" ? "TRUE" : "FALSE";
      } else if (type === "e") {
        value = "";
      } else {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
        if (vm) {
          const raw = vm[1].trim();
          const styleIdx = attrs.s !== undefined ? Number(attrs.s) : -1;
          const numeric = Number(raw);
          if (raw !== "" && Number.isFinite(numeric) && dateStyles.has(styleIdx)) {
            value = excelSerialToIsoDate(numeric);
          } else {
            value = raw;
          }
        }
      }

      if (value !== "") {
        currentRow[colIdx] = value;
      }
    }
  }

  // Fill sparse rows/cells with empty strings for clean iteration.
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!row) {
      rows[r] = [];
      continue;
    }
    for (let c = 0; c < row.length; c++) {
      if (row[c] === undefined) row[c] = "";
    }
  }

  // Extract explicit hyperlinks (<hyperlink ref="L9" r:id="rId1"/>).
  const hlRe = /<hyperlink\b([^>]*?)\/>/g;
  let hm: RegExpExecArray | null;
  while ((hm = hlRe.exec(xml))) {
    const attrs = parseAttrs(hm[1]);
    const ref = (attrs.ref || "").split(":")[0];
    const target = attrs["r:id"] ? sheetRels.get(attrs["r:id"]) : undefined;
    const coords = ref ? cellRefToCoords(ref) : null;
    if (coords && target && /^https?:\/\//i.test(target)) {
      links[`${coords.row}:${coords.col}`] = target;
    }
  }

  return { rows, links };
}

export function readXlsxWorkbook(buffer: Buffer): XlsxSheet[] {
  const entries = unzipEntries(buffer);
  const workbookXml = entries.get("xl/workbook.xml")?.toString("utf8");
  if (!workbookXml) throw new Error("MISSING_WORKBOOK_XML");

  const workbookRels = parseRelationships(entries.get("xl/_rels/workbook.xml.rels")?.toString("utf8"));
  const sharedStringsXml = entries.get("xl/sharedStrings.xml")?.toString("utf8");
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : [];
  const dateStyles = parseDateStyleIndices(entries.get("xl/styles.xml")?.toString("utf8"));

  const sheets: XlsxSheet[] = [];
  const sheetRe = /<sheet\b([^>]*?)\/>/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml))) {
    const attrs = parseAttrs(sm[1]);
    const name = attrs.name || "";
    const state = (attrs.state || "").toLowerCase();
    const hidden = state === "hidden" || state === "veryhidden";
    const rid = attrs["r:id"] || "";
    const rawTarget = workbookRels.get(rid) || "";
    const target = rawTarget.startsWith("/")
      ? rawTarget.slice(1)
      : rawTarget.startsWith("xl/")
        ? rawTarget
        : `xl/${rawTarget}`;

    if (hidden) {
      sheets.push({ name, hidden: true, rows: [], links: {} });
      continue;
    }

    const sheetXml = entries.get(target)?.toString("utf8");
    if (!sheetXml) continue;
    const relPath = target.replace(/\/([^/]+)$/, "/_rels/$1.rels");
    const sheetRels = parseRelationships(entries.get(relPath)?.toString("utf8"));
    const parsed = parseWorksheet(sheetXml, sharedStrings, dateStyles, sheetRels);
    sheets.push({ name, hidden: false, rows: parsed.rows, links: parsed.links });
  }
  return sheets;
}
