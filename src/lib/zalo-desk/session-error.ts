export const DESK_SESSION_EXPIRED = "Phiên Zalo đã hết hiệu lực. Quét lại mã QR bằng đúng tài khoản để tiếp tục đồng bộ.";

export function isDeskSessionExpired(error: unknown) {
  if (!(error instanceof Error)) return false;
  return /\bzpw_sek\b/i.test(error.message) ||
    (error.name === "ZcaApiError" && "code" in error && error.code === 600);
}
