import "server-only";

/** Short Server-Timing value. No PII. `payload` desc is the JSON byte length. */
export function serverTimingHeader(startedAt: number, bytes?: number): string {
  const dur = Math.max(0, Math.round(performance.now() - startedAt));
  if (bytes == null) return `app;dur=${dur}`;
  return `app;dur=${dur}, payload;desc="${bytes}"`;
}

export function jsonResponse(
  body: unknown,
  startedAt: number,
  init?: { status?: number; headers?: HeadersInit },
): Response {
  const json = JSON.stringify(body);
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json; charset=utf-8");
  }
  headers.set(
    "Server-Timing",
    serverTimingHeader(startedAt, Buffer.byteLength(json)),
  );
  return new Response(json, { status: init?.status ?? 200, headers });
}
