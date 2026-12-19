/** Client-safe helpers for Zalo-like sticker keyword suggestions. */

export function normalizeStickerKeyword(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function stickerKeywordSet(keywords: Iterable<string> = []): Set<string> {
  const known = new Set<string>();
  for (const keyword of keywords) {
    const normalized = normalizeStickerKeyword(keyword);
    if (normalized) known.add(normalized);
  }
  return known;
}

export function deskStickerKeywordCandidate(
  draft: string,
  keywords: Iterable<string> | Set<string> = [],
): string | null {
  if (draft.includes("\n")) return null;
  const text = normalizeStickerKeyword(draft);
  if (!text || text.length > 40) return null;
  const tokens = text.split(" ").filter(Boolean);
  if (tokens.length === 0 || tokens.length > 4) return null;

  const known = keywords instanceof Set ? keywords : stickerKeywordSet(keywords);
  if (known.size > 0) {
    if (known.has(text)) return text;
    const last = tokens[tokens.length - 1] ?? "";
    if (last && known.has(last) && tokens.length <= 3) return last;
    return null;
  }

  // Keywords have not loaded yet: only probe a single short token, never every draft.
  if (tokens.length === 1 && text.length >= 2 && text.length <= 24) return text;
  return null;
}
