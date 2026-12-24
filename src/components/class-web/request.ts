export class ClassRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable = false,
  ) {
    super(message);
  }
}
export function lostAccess(e: unknown) {
  return e instanceof ClassRequestError && e.status >= 400 && e.status < 500;
}
export function readError(e: unknown) {
  if (e instanceof ClassRequestError && e.status === 401)
    return "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.";
  return lostAccess(e)
    ? "Không thể xác nhận quyền xem lớp. Vui lòng liên hệ Học vụ."
    : "Tạm thời chưa tải được dữ liệu. Hãy kiểm tra kết nối và thử lại.";
}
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
  if (!res.ok || !value)
    throw new ClassRequestError(
      value?.error || "Không kết nối được máy chủ.",
      res.status,
      !!value?.retryable,
    );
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
