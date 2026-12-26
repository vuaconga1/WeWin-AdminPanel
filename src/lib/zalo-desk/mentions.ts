export type DeskMember = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  isSelf?: boolean;
};

export type DeskMention = { uid: string; pos: number; len: number };

// zca-js serializes this UID as a type-1 group mention.
export const EVERYONE_UID = "-1";

function searchKey(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

export function mentionSuggestions(members: DeskMember[], input: string): DeskMember[] {
  const query = searchKey(input);
  const matches = members.filter(m => !m.isSelf && readableName(m.displayName) &&
    searchKey(m.displayName).includes(query));
  const alias = ["all", "mọi người"].find(name => searchKey(name).startsWith(query));
  if (alias && (!query || matches.length || query === searchKey(alias))) {
    const everyone = { id: EVERYONE_UID, displayName: query ? alias : "mọi người", avatarUrl: null };
    // Keep a person as the default for partial names such as @a.
    if (query === searchKey(alias)) matches.unshift(everyone);
    else matches.splice(Math.min(1, matches.length), 0, everyone);
  }
  return matches;
}

export function readableName(name?: string) {
  const value = name?.trim();
  return value && !/^(?:\d{6,}|unknown|me)$/i.test(value) ? value : "";
}

// Phone backups can retain the visible text without Zalo's mention offsets.
export function splitMentions(text: string, names: string[]) {
  if (!text.includes("@") || !names.length) return [text];
  const alternatives = names.filter(Boolean).sort((a,b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!alternatives.length) return [text];
  return text.split(new RegExp("(?<![\\p{L}\\p{N}_.])(@(?:" + alternatives.join("|") + "))(?![\\p{L}\\p{N}_])", "giu"));
}

// Preserve selected identities across edits, including duplicate display names.
// Offsets in zca-js are UTF-16 indices, just like textarea.selectionStart.
export function editMentions(before: string, after: string, spans: DeskMention[]) {
  if (!spans.length || before === after) return spans;
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = before.length;
  const delta = after.length - before.length;
  while (end > start && end + delta > start && before[end-1] === after[end+delta-1]) end--;
  return spans.flatMap(span => {
    if (span.pos + span.len <= start) return [span];
    if (span.pos >= end) return [{ ...span, pos: span.pos + delta }];
    return [];
  });
}
