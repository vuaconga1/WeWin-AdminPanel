/** Split long Desk text the way personal Zalo does: sequential bubbles. */

import type { DeskMention } from "@/lib/zalo-desk/mentions";
import { trimDeskTextPayload, type DeskStyleRange } from "@/lib/zalo-desk/text-styles";

/** Personal Zalo PC splits a chat bubble around 3000 UTF-16 units. */
export const DESK_TEXT_CHUNK_LIMIT = 3000;
/** One send cannot flood a conversation. 10 chunks of 3000 plus a short tail. */
export const DESK_TEXT_TOTAL_LIMIT = 30_000;
export const DESK_TEXT_MAX_CHUNKS = 12;
export const DESK_TEXT_MAX_STYLES = 240;

export type DeskTextChunk = {
  text: string;
  styles: DeskStyleRange[];
  mentions: DeskMention[];
};

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function mentionCovering(mentions: DeskMention[], index: number): DeskMention | null {
  return mentions.find((mention) => mention.pos < index && mention.pos + mention.len > index) ?? null;
}

function chooseCut(
  text: string,
  start: number,
  limit: number,
  mentions: DeskMention[],
): number {
  if (text.length - start <= limit) return text.length;
  let end = start + limit;
  if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;

  const blocked = mentionCovering(mentions, end);
  if (blocked && blocked.pos > start) end = blocked.pos;

  const window = text.slice(start, end);
  const minKeep = Math.max(1, Math.floor(window.length / 2));
  const paragraph = window.lastIndexOf("\n\n");
  const line = window.lastIndexOf("\n");
  const space = window.lastIndexOf(" ");
  let relative = -1;
  if (paragraph >= minKeep) relative = paragraph + 2;
  else if (line >= minKeep) relative = line + 1;
  else if (space >= minKeep) relative = space + 1;

  if (relative > 0) {
    let candidate = start + relative;
    const mention = mentionCovering(mentions, candidate);
    if (mention && mention.pos > start) candidate = mention.pos;
    if (candidate > start) end = candidate;
  }

  if (end <= start) end = Math.min(text.length, start + Math.max(1, limit));
  return end;
}

function clipStyles(styles: DeskStyleRange[], start: number, end: number): DeskStyleRange[] {
  const out: DeskStyleRange[] = [];
  for (const style of styles) {
    const from = Math.max(style.start, start);
    const to = Math.min(style.start + style.len, end);
    if (to <= from) continue;
    out.push({ ...style, start: from - start, len: to - from });
  }
  return out;
}

function clipMentions(mentions: DeskMention[], start: number, end: number): DeskMention[] {
  return mentions
    .filter((mention) => mention.pos >= start && mention.pos + mention.len <= end)
    .map((mention) => ({ ...mention, pos: mention.pos - start }));
}

export function trimDeskSendPayload(
  text: string,
  styles: DeskStyleRange[] = [],
  mentions: DeskMention[] = [],
): { text: string; styles: DeskStyleRange[]; mentions: DeskMention[] } {
  const lead = text.length - text.trimStart().length;
  const trimmed = trimDeskTextPayload(text, styles);
  const end = lead + trimmed.text.length;
  return {
    text: trimmed.text,
    styles: trimmed.styles,
    mentions: mentions
      .filter((mention) => mention.pos >= lead && mention.pos + mention.len <= end)
      .map((mention) => ({ ...mention, pos: mention.pos - lead })),
  };
}

export function splitDeskTextMessage(
  text: string,
  styles: DeskStyleRange[] = [],
  mentions: DeskMention[] = [],
  limit = DESK_TEXT_CHUNK_LIMIT,
): DeskTextChunk[] {
  if (!text) return [];
  if (text.length > DESK_TEXT_TOTAL_LIMIT) {
    throw new Error("TEXT_TOO_LONG");
  }
  const chunks: DeskTextChunk[] = [];
  let start = 0;
  while (start < text.length) {
    const end = chooseCut(text, start, limit, mentions);
    const piece = text.slice(start, end);
    if (!piece) break;
    chunks.push({
      text: piece,
      styles: clipStyles(styles, start, end),
      mentions: clipMentions(mentions, start, end),
    });
    start = end;
    if (chunks.length > DESK_TEXT_MAX_CHUNKS) throw new Error("TEXT_TOO_LONG");
  }
  return chunks;
}
