import "server-only";

const OA_FETCH_TIMEOUT_MS = 15_000;
const OA_QUOTA_RETRIES = 4;
const OA_TRANSIENT_RETRIES = 2;

export type ZaloOaApiMessage = {
  src?: number;
  time?: number;
  type?: string;
  message?: string;
  message_id?: string;
  from_id?: string | number;
  to_id?: string | number;
  from_display_name?: string;
  from_avatar?: string;
  to_display_name?: string;
  to_avatar?: string;
  thumb?: string;
  url?: string;
  description?: string;
  location?: string;
  links?: unknown;
  name?: string;
  size?: string | number;
};

type ZaloOaApiResponse<T> = {
  error?: number;
  message?: string;
  data?: T;
};

export class ZaloOaApiError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Growth OA is 100 req/min and shares quota with the live OA. Default ~50/min. */
function historyPaceMs(): number {
  const raw = Number(process.env.ZALO_OA_HISTORY_PACE_MS || 1200);
  if (!Number.isFinite(raw)) return 1200;
  return Math.min(Math.max(Math.round(raw), 600), 5000);
}

function msUntilNextMinute(): number {
  return 60_000 - (Date.now() % 60_000) + 1_500;
}

declare global {
  // eslint-disable-next-line no-var
  var __zaloOaLastCallAt: number | undefined;
}

async function waitForPaceSlot(): Promise<void> {
  const pace = historyPaceMs();
  const last = globalThis.__zaloOaLastCallAt || 0;
  const wait = last + pace - Date.now();
  if (wait > 0) await sleep(wait);
  globalThis.__zaloOaLastCallAt = Date.now();
}

/** Official OA GET with `data` JSON query and `access_token` header. */
export async function zaloOaGet<T>(
  path: string,
  data: Record<string, unknown>,
  accessToken: string,
): Promise<T> {
  const url = new URL(`https://openapi.zalo.me/${path.replace(/^\//, "")}`);
  url.searchParams.set("data", JSON.stringify(data));

  let lastError: unknown;
  let quotaAttempts = 0;
  let transientAttempts = 0;

  while (quotaAttempts <= OA_QUOTA_RETRIES && transientAttempts <= OA_TRANSIENT_RETRIES) {
    await waitForPaceSlot();
    try {
      const res = await fetch(url.toString(), {
        method: "GET",
        headers: { access_token: accessToken },
        signal: AbortSignal.timeout(OA_FETCH_TIMEOUT_MS),
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as ZaloOaApiResponse<T> | null;
      const code = Number(json?.error ?? (res.ok ? 0 : -1));
      if (!json || code !== 0) {
        const message = json?.message || `ZALO_OA_HTTP_${res.status}`;
        if (code === -32 && quotaAttempts < OA_QUOTA_RETRIES) {
          quotaAttempts += 1;
          const waitMs = msUntilNextMinute();
          console.warn(
            `[zalo-oa] rate limited, waiting ${waitMs}ms before retry ${quotaAttempts}/${OA_QUOTA_RETRIES}`,
          );
          await sleep(waitMs);
          continue;
        }
        if (
          (code === -216 || res.status >= 500) &&
          transientAttempts < OA_TRANSIENT_RETRIES
        ) {
          transientAttempts += 1;
          await sleep(400);
          continue;
        }
        throw new ZaloOaApiError(code, message);
      }
      return json.data as T;
    } catch (err) {
      lastError = err;
      if (err instanceof ZaloOaApiError) throw err;
      if (transientAttempts < OA_TRANSIENT_RETRIES) {
        transientAttempts += 1;
        await sleep(400);
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("ZALO_OA_REQUEST_FAILED");
}

export async function paceOaApi(): Promise<void> {
  await waitForPaceSlot();
}
