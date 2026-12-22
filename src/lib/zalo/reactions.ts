const ANGRY_ICON = ":-((";

export const OA_REACT_ICONS = [
  ":>",
  "--b",
  ANGRY_ICON,
  "/-strong",
  "/-heart",
  ":-h",
  ":o",
  "/-remove",
] as const;

export type OaReactIcon = (typeof OA_REACT_ICONS)[number];

export const OA_REACT_LABEL: Record<string, string> = {
  ":>": "😆",
  "--b": "😢",
  [ANGRY_ICON]: "😡",
  "/-strong": "👍",
  "/-heart": "❤️",
  ":-h": "😮",
  ":o": "😲",
  "/-remove": "Gỡ",
};

export type OaReaction = {
  icon: string;
  from: string;
  at: string;
};

export function parseReactions(raw: unknown): OaReaction[] {
  if (!Array.isArray(raw)) return [];
  const out: OaReaction[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const icon = String((row as { icon?: unknown }).icon || "").trim();
    const from = String((row as { from?: unknown }).from || "").trim();
    const at = String((row as { at?: unknown }).at || "").trim();
    if (!icon || !from) continue;
    out.push({ icon, from, at: at || new Date().toISOString() });
  }
  return out;
}

export function mergeReaction(
  current: unknown,
  next: { icon: string; from: string; at?: string },
): OaReaction[] {
  const rows = parseReactions(current).filter((r) => r.from !== next.from);
  if (next.icon === "/-remove") return rows;
  rows.push({
    icon: next.icon,
    from: next.from,
    at: next.at || new Date().toISOString(),
  });
  return rows.slice(-50);
}

export function isOaReactIcon(value: string): value is OaReactIcon {
  return (OA_REACT_ICONS as readonly string[]).includes(value);
}

/** History/webhook sometimes store a reaction icon as plain message text. */
export function formatOaReactionNotice(text: string): string | null {
  const icon = text.trim();
  if (!isOaReactIcon(icon) || icon === "/-remove") return null;
  return `đã thả cảm xúc ${OA_REACT_LABEL[icon] || icon}`;
}
