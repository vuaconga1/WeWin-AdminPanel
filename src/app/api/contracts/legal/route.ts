import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import { MAX_REQUEST_BODY_BYTES } from "@/lib/contracts/legal";
import { LegalFileError } from "@/lib/contracts/legal-files";
import {
  askClaude,
  legalRequest,
  normalizeJsonLegalInput,
  parseMultipartLegalInput,
  type NormalizedLegalRequest,
} from "@/lib/contracts/legal-service";
import { consumeRateLimit } from "@/lib/simple-rate-limit";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY = MAX_REQUEST_BODY_BYTES;

function error(code: string, status: number) {
  return NextResponse.json({ code }, { status, headers: NO_STORE });
}

async function readBoundedBody(request: Request): Promise<Buffer | NextResponse> {
  if (Number(request.headers.get("content-length")) > MAX_BODY) {
    return error("TOO_LARGE", 413);
  }
  const stream = request.body?.getReader();
  if (!stream) return error("INVALID_INPUT", 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await stream.cancel();
        return error("TOO_LARGE", 413);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } catch {
    return error("INVALID_INPUT", 400);
  }
}

async function readInput(
  request: Request,
  rawContentType: string,
  baseContentType: string,
): Promise<NormalizedLegalRequest | NextResponse> {
  const buffer = await readBoundedBody(request);
  if (buffer instanceof NextResponse) return buffer;

  if (baseContentType === "multipart/form-data") {
    try {
      const formData = await new Response(new Uint8Array(buffer), {
        headers: { "content-type": rawContentType },
      }).formData();
      return await parseMultipartLegalInput(formData);
    } catch (err) {
      if (err instanceof LegalFileError) {
        const status =
          err.code === "TOO_LARGE"
            ? 413
            : err.code === "LEGAL_EMPTY_DOCUMENT"
              ? 422
              : 400;
        return error(err.code, status);
      }
      return error("INVALID_INPUT", 400);
    }
  }

  try {
    const parsed = legalRequest.safeParse(JSON.parse(buffer.toString("utf8")));
    if (!parsed.success) {
      const code = parsed.error.issues.find(
        (issue) =>
          issue.message === "TOO_LARGE" ||
          issue.message === "LEGAL_EMPTY_DOCUMENT",
      )?.message;
      if (code === "TOO_LARGE") return error("TOO_LARGE", 413);
      if (code === "LEGAL_EMPTY_DOCUMENT") {
        return error("LEGAL_EMPTY_DOCUMENT", 422);
      }
      return error("INVALID_INPUT", 400);
    }
    return normalizeJsonLegalInput(parsed.data);
  } catch {
    return error("INVALID_INPUT", 400);
  }
}

export async function POST(request: Request) {
  const auth = await requirePanelApi({ page: "contracts.legal" });
  if (!auth.ok) return error(auth.code, auth.status);
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return error("FORBIDDEN_ROLE", 403);
  }

  const rawContentType = request.headers.get("content-type") ?? "";
  const baseContentType = rawContentType.split(";")[0].trim().toLowerCase();
  if (
    baseContentType !== "application/json" &&
    baseContentType !== "multipart/form-data"
  ) {
    return error("INVALID_INPUT", 415);
  }

  for (const [windowSeconds, limit] of [
    [60, 6],
    [3600, 40],
  ]) {
    const quota = await consumeRateLimit({
      scope: "contracts.legal." + windowSeconds,
      identity: auth.user.id,
      limit,
      windowSeconds,
    });
    if (!quota.allowed) {
      return NextResponse.json(
        { code: "RATE_LIMITED" },
        {
          status: 429,
          headers: {
            ...NO_STORE,
            "Retry-After": String(quota.retryAfterSeconds),
          },
        },
      );
    }
  }

  const input = await readInput(request, rawContentType, baseContentType);
  if (input instanceof NextResponse) return input;
  const result = await askClaude(input, request.signal, auth.user);
  if (result.reply) return NextResponse.json(result.reply, { headers: NO_STORE });
  return error(result.code, result.status);
}
