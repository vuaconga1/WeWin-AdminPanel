export class TicketApiError extends Error {
  code: string;
  fields: Record<string, string>;
  status: number;
  constructor(code: string, status: number, fields?: Record<string, string>) {
    super(code);
    this.code = code;
    this.status = status;
    this.fields = fields ?? {};
  }
}

export async function ticketFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new TicketApiError("SERVER_ERROR", 0);
  }
  const body = (await res.json().catch(() => null)) as
    | (T & { code?: string; fields?: Record<string, string> })
    | null;
  if (!res.ok) {
    throw new TicketApiError(
      body?.code ?? "SERVER_ERROR",
      res.status,
      body?.fields,
    );
  }
  return body as T;
}

export function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function formatVnDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatVnDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Current "YYYY-MM-DD" in Asia/Bangkok. */
export function vnTodayIso(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function vnCurrentMonth(): string {
  return vnTodayIso().slice(0, 7);
}
