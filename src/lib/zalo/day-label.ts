export type ZaloDayParts = { y: number; m: number; d: number };

/** Calendar day in the viewer zone, or in `timeZone` when the chat clock uses one. */
export function zaloDayParts(iso: string, timeZone?: string): ZaloDayParts | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  if (!timeZone) {
    return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  const y = pick("year");
  const m = pick("month");
  const d = pick("day");
  if (!y || !m || !d) return null;
  return { y, m, d };
}

export function zaloCalendarDayKey(iso: string, timeZone?: string): string {
  const parts = zaloDayParts(iso, timeZone);
  if (!parts) return "";
  return `${parts.y}-${parts.m}-${parts.d}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Zalo chat date chip: "Hôm nay", "Hôm qua", otherwise `dd/MM/yyyy`.
 * `now` is injectable so tests do not depend on the clock.
 */
export function formatZaloDayLabel(
  iso: string,
  now = new Date(),
  timeZone?: string,
): string {
  const parts = zaloDayParts(iso, timeZone);
  const today = zaloDayParts(now.toISOString(), timeZone);
  if (!parts || !today) return "";
  const dayDiff = Math.round(
    (Date.UTC(today.y, today.m - 1, today.d) - Date.UTC(parts.y, parts.m - 1, parts.d)) /
      86_400_000,
  );
  if (dayDiff === 0) return "Hôm nay";
  if (dayDiff === 1) return "Hôm qua";
  return `${pad2(parts.d)}/${pad2(parts.m)}/${parts.y}`;
}
