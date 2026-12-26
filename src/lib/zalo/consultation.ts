export const OA_FREE_MS = 48 * 60 * 60 * 1000;
export const ZALO_OA_CS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// The inbox cannot observe every qualifying interaction. OA decides eligibility.
export function consultationNotice(lastInboundAt?: string | null, now = Date.now()) {
  const age = now - Date.parse(lastInboundAt ?? "");
  if (!Number.isFinite(age)) return "Chưa rõ lần tương tác cuối. Zalo có thể tính phí hoặc từ chối tin.";
  if (age >= ZALO_OA_CS_WINDOW_MS) return "Đã qua 7 ngày từ tin khách gần nhất. Zalo có thể từ chối tin tư vấn. Có thể dùng mẫu ZBS đã duyệt.";
  return age >= OA_FREE_MS ? "Đã qua 48 giờ. Zalo có thể tính phí tin tư vấn." : "";
}
