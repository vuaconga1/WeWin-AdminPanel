/** Client-safe Zalo text style ranges used by Desk composer, send API, and bubbles. */

export const DESK_TEXT_STYLE_CODES = [
  "b",
  "i",
  "u",
  "s",
  "c_db342e",
  "c_f27806",
  "c_f7b503",
  "c_15a85f",
  "f_13",
  "f_18",
  "lst_1",
  "lst_2",
  "ind_$",
] as const;

export type DeskTextStyleCode = (typeof DESK_TEXT_STYLE_CODES)[number];

export type DeskStyleRange = {
  start: number;
  len: number;
  st: DeskTextStyleCode;
  indentSize?: number;
};

export const DESK_STYLE_CLASS: Record<DeskTextStyleCode, string> = {
  b: "font-bold",
  i: "italic",
  u: "underline",
  s: "line-through",
  c_db342e: "text-[#db342e]",
  c_f27806: "text-[#f27806]",
  c_f7b503: "text-[#c99200]",
  c_15a85f: "text-[#15a85f]",
  f_13: "text-[13px]",
  f_18: "text-[18px]",
  lst_1: "block pl-4",
  lst_2: "block pl-4",
  "ind_$": "inline-block",
};

const STYLE_SET = new Set<string>(DESK_TEXT_STYLE_CODES);
const MAX_STYLES = 80;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function asInt(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) ? n : null;
}

function normalizeStyleCode(raw: unknown): { st: DeskTextStyleCode; indentSize?: number } | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim();
  if (STYLE_SET.has(code)) {
    return code === "ind_$" ? { st: "ind_$", indentSize: 1 } : { st: code as DeskTextStyleCode };
  }
  const indent = /^ind_(\d+)$/.exec(code);
  if (!indent) return null;
  const size = Math.max(1, Math.min(8, Math.round(Number(indent[1]) / 10) || 1));
  return { st: "ind_$", indentSize: size };
}

export function parseDeskStyleRanges(raw: unknown, textLength: number): DeskStyleRange[] {
  const source = Array.isArray(raw) ? raw : [];
  const out: DeskStyleRange[] = [];
  for (const item of source) {
    if (out.length >= MAX_STYLES) break;
    const rec = asRecord(item);
    if (!rec) continue;
    const start = asInt(rec.start);
    const len = asInt(rec.len);
    const normalized = normalizeStyleCode(rec.st);
    if (start == null || len == null || !normalized) continue;
    if (start < 0 || len <= 0 || start >= textLength) continue;
    const clipped = Math.min(len, textLength - start);
    if (clipped <= 0) continue;
    const indentSize =
      normalized.st === "ind_$"
        ? Math.max(1, Math.min(8, asInt(rec.indentSize) ?? normalized.indentSize ?? 1))
        : undefined;
    out.push({
      start,
      len: clipped,
      st: normalized.st,
      ...(indentSize ? { indentSize } : {}),
    });
  }
  return out;
}

function stylesFromUnknown(raw: unknown, textLength: number): DeskStyleRange[] {
  const parsed = parseJson(raw);
  if (Array.isArray(parsed)) return parseDeskStyleRanges(parsed, textLength);
  const rec = asRecord(parsed);
  if (!rec) return [];
  if (Array.isArray(rec.styles)) return parseDeskStyleRanges(rec.styles, textLength);
  const nested = parseJson(rec.textProperties ?? rec.propertyExt ?? rec.ext);
  if (nested !== parsed) return stylesFromUnknown(nested, textLength);
  const ext = asRecord(parseJson(rec.ext));
  if (ext) return stylesFromUnknown(ext, textLength);
  return [];
}

/** Pull Zalo `textProperties.styles` from a live/history payload or stored meta. */
export function parseZaloMessageStyles(data: unknown, textLength: number): DeskStyleRange[] {
  if (textLength <= 0) return [];
  const rec = asRecord(data);
  if (!rec) return stylesFromUnknown(data, textLength);
  const content = asRecord(parseJson(rec.content)) ?? asRecord(rec.content);
  const params = asRecord(parseJson(content?.params ?? rec.params));
  const candidates = [
    rec.styles,
    rec.textProperties,
    rec.propertyExt,
    asRecord(rec.propertyExt)?.ext,
    rec.meta,
    asRecord(rec.meta)?.styles,
    content?.styles,
    content?.textProperties,
    content?.propertyExt,
    asRecord(content?.propertyExt)?.ext,
    params?.styles,
    params?.textProperties,
  ];
  for (const candidate of candidates) {
    const styles = stylesFromUnknown(candidate, textLength);
    if (styles.length > 0) return styles;
  }
  return [];
}

export function trimDeskTextPayload(
  text: string,
  styles: DeskStyleRange[] = [],
): { text: string; styles: DeskStyleRange[] } {
  const start = text.length - text.trimStart().length;
  const trimmed = text.trim();
  if (!trimmed) return { text: "", styles: [] };
  const next = styles
    .map((style) => {
      const from = Math.max(style.start, start);
      const to = Math.min(style.start + style.len, start + trimmed.length);
      const len = to - from;
      if (len <= 0) return null;
      return { ...style, start: from - start, len };
    })
    .filter((style): style is DeskStyleRange => Boolean(style));
  return { text: trimmed, styles: next };
}

export type DeskStyledSlice = {
  text: string;
  styles: DeskStyleRange[];
};

export function sliceDeskStyledText(text: string, styles: DeskStyleRange[]): DeskStyledSlice[] {
  if (!text) return [];
  if (styles.length === 0) return [{ text, styles: [] }];
  const bounds = new Set<number>([0, text.length]);
  for (const style of styles) {
    bounds.add(Math.max(0, Math.min(text.length, style.start)));
    bounds.add(Math.max(0, Math.min(text.length, style.start + style.len)));
  }
  const points = [...bounds].sort((a, b) => a - b);
  const slices: DeskStyledSlice[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    slices.push({
      text: text.slice(start, end),
      styles: styles.filter((style) => style.start <= start && style.start + style.len >= end),
    });
  }
  return slices;
}

export function deskStyleClassName(styles: DeskStyleRange[]): string {
  const classes: string[] = [];
  const seen = new Set<string>();
  for (const style of styles) {
    const cls = DESK_STYLE_CLASS[style.st];
    if (!cls || seen.has(cls)) continue;
    seen.add(cls);
    classes.push(cls);
  }
  const indent = styles.find((style) => style.st === "ind_$")?.indentSize ?? 0;
  if (indent >= 2) classes.push("pl-8");
  else if (indent === 1) classes.push("pl-4");
  return classes.join(" ");
}
