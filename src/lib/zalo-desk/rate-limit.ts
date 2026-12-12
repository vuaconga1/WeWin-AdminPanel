import "server-only";

type Bucket = { minute: number[]; day: number[] };

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskSendBuckets: Map<string, Bucket> | undefined;
}

function buckets(): Map<string, Bucket> {
  if (!globalThis.__zaloDeskSendBuckets) {
    globalThis.__zaloDeskSendBuckets = new Map();
  }
  return globalThis.__zaloDeskSendBuckets;
}

function limits() {
  const perMinute = Number(process.env.ZALO_DESK_SEND_PER_MINUTE || "20");
  const perDay = Number(process.env.ZALO_DESK_SEND_PER_DAY || "200");
  return {
    perMinute: Number.isFinite(perMinute) && perMinute > 0 ? perMinute : 20,
    perDay: Number.isFinite(perDay) && perDay > 0 ? perDay : 200,
  };
}

/** Returns null if allowed; otherwise machine code. */
export function checkSendRateLimit(accountId: string): string | null {
  const now = Date.now();
  const { perMinute, perDay } = limits();
  const map = buckets();
  let b = map.get(accountId);
  if (!b) {
    b = { minute: [], day: [] };
    map.set(accountId, b);
  }
  const minuteCut = now - 60_000;
  const dayCut = now - 86_400_000;
  b.minute = b.minute.filter((t) => t >= minuteCut);
  b.day = b.day.filter((t) => t >= dayCut);
  if (b.minute.length >= perMinute) return "RATE_LIMIT_MINUTE";
  if (b.day.length >= perDay) return "RATE_LIMIT_DAY";
  b.minute.push(now);
  b.day.push(now);
  return null;
}
