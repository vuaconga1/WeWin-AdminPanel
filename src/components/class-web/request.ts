export async function request<T>(
  url: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const value = await res.json().catch(() => null);
  if (!res.ok || !value) throw new Error(value?.error || "Không kết nối được máy chủ.");
  return value;
}
export const clock = (stamp: Date | string | null) =>
  stamp
    ? new Date(stamp).toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        timeStyle: "short",
        dateStyle: "short",
      })
    : "Chờ đọc Sheet";
