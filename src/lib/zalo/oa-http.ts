import "server-only";

const OA_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 20_000;

export type ZaloOaJson = {
  error?: number;
  message?: string;
  data?: unknown;
  msg_id?: string;
  sent_time?: string;
  quota?: unknown;
};

export class ZaloOaHttpError extends Error {
  code: string;
  zaloCode: number;
  constructor(code: string, zaloCode = -1) {
    super(code);
    this.code = code;
    this.zaloCode = zaloCode;
  }
}

function failMessage(json: ZaloOaJson | null, status: number): string {
  const raw = (json?.message || "").trim();
  if (raw) return raw;
  return `ZALO_HTTP_${status}`;
}

export async function zaloOaPostJson(
  url: string,
  accessToken: string,
  body: unknown,
  timeoutMs = OA_TIMEOUT_MS,
): Promise<ZaloOaJson> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      access_token: accessToken,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as ZaloOaJson | null;
  if (!res.ok || !json || Number(json.error ?? 0) !== 0) {
    throw new ZaloOaHttpError(
      failMessage(json, res.status),
      Number(json?.error ?? -1),
    );
  }
  return json;
}

export async function zaloOaGetJson(
  url: string,
  accessToken: string,
  timeoutMs = OA_TIMEOUT_MS,
): Promise<ZaloOaJson> {
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      access_token: accessToken,
    },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as ZaloOaJson | null;
  if (!res.ok || !json || Number(json.error ?? 0) !== 0) {
    throw new ZaloOaHttpError(
      failMessage(json, res.status),
      Number(json?.error ?? -1),
    );
  }
  return json;
}

export async function zaloOaUpload(
  url: string,
  accessToken: string,
  bytes: Buffer,
  filename: string,
  mimeType: string,
): Promise<ZaloOaJson> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  form.append("file", blob, filename);
  const res = await fetch(url, {
    method: "POST",
    headers: { access_token: accessToken },
    body: form,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as ZaloOaJson | null;
  if (!res.ok || !json || Number(json.error ?? 0) !== 0) {
    throw new ZaloOaHttpError(
      failMessage(json, res.status) || `ZALO_UPLOAD_FAILED_${res.status}`,
      Number(json?.error ?? -1),
    );
  }
  return json;
}

export function oaData<T>(json: ZaloOaJson): T {
  return (json.data ?? {}) as T;
}
