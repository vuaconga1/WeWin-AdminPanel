export class WeworkError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function weworkStatus(code: string): number {
  if (code === "FORBIDDEN" || code === "EMAIL_REQUIRED" || code === "STAFF_REQUIRED") return 403;
  if (code === "NOT_FOUND") return 404;
  if (code === "STALE_VERSION") return 409;
  return 400;
}
