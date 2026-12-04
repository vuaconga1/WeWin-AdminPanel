import { NextResponse } from "next/server";
import { fastbotsWebhookBodySchema } from "@/lib/fastbots/schemas";
import {
  recordWebhookEvent,
  upsertFastbotsWebhookPayload,
} from "@/lib/fastbots/store";
import {
  getFastbotsWebhookSecret,
  verifyFastbotsWebhookRequest,
} from "@/lib/fastbots/webhook-auth";
import {
  consumeRateLimit,
  requestClientIp,
} from "@/lib/simple-rate-limit";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

function bodyBytesOf(request: Request): number | null {
  const header = request.headers.get("content-length")?.trim();
  const parsed = header ? Number(header) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      message: "Fastbots webhook is ready. Use POST with ?secret=…",
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const clientIp = requestClientIp(request);
  const bodyBytes = bodyBytesOf(request);

  if (!getFastbotsWebhookSecret()) {
    await recordWebhookEvent({
      outcome: "NOT_CONFIGURED",
      bodyBytes,
      clientIp,
    });
    return NextResponse.json(
      { code: "WEBHOOK_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE },
    );
  }

  if (!verifyFastbotsWebhookRequest(request)) {
    await recordWebhookEvent({
      outcome: "UNAUTHORIZED",
      bodyBytes,
      clientIp,
    });
    return NextResponse.json(
      { code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE },
    );
  }

  const limit = await consumeRateLimit({
    scope: "webhook:fastbots",
    identity: clientIp,
    limit: 120,
    windowSeconds: 60,
  });
  if (!limit.allowed) {
    await recordWebhookEvent({
      outcome: "RATE_LIMITED",
      bodyBytes,
      clientIp,
    });
    return NextResponse.json(
      { code: "RATE_LIMITED" },
      {
        status: 429,
        headers: {
          ...NO_STORE,
          "Retry-After": String(limit.retryAfterSeconds),
        },
      },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = fastbotsWebhookBodySchema.safeParse(raw);
  if (!parsed.success) {
    await recordWebhookEvent({
      outcome: "INVALID_INPUT",
      raw,
      bodyBytes,
      clientIp,
    });
    return NextResponse.json(
      { code: "INVALID_INPUT" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await upsertFastbotsWebhookPayload(parsed.data);
    await recordWebhookEvent({
      outcome: result.upserted === 0 ? "SKIPPED" : "ACCEPTED",
      raw: parsed.data,
      bodyBytes,
      upserted: result.upserted,
      skipped: result.skipped,
      clientIp,
    });
    return NextResponse.json(
      { ok: true, ...result },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    console.error("[webhooks/fastbots]", error);
    await recordWebhookEvent({
      outcome: "SERVER_ERROR",
      raw: parsed.data,
      bodyBytes,
      clientIp,
    });
    return NextResponse.json(
      { code: "SERVER_ERROR" },
      { status: 500, headers: NO_STORE },
    );
  }
}
