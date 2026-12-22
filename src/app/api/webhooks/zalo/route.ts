import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getZaloServerConfig } from "@/lib/zalo/config";
import {
  getZaloOaSecretKey,
  getZaloWebhookSecrets,
  verifyZaloWebhookSignature,
} from "@/lib/zalo/webhook-auth";
import {
  consumeRateLimit,
  requestClientIp,
} from "@/lib/simple-rate-limit";
import { zaloWebhookUrl } from "@/lib/zalo/oauth";
import {
  applyOaChatNow,
  applyOaFollow,
  applyOaMessageReceipt,
  applyOaReaction,
  applyOaSubmitInfo,
  ingestInboundZaloMessage,
} from "@/lib/zalo/store";
import {
  parseOaWebhook,
  type OaWebhookPayload,
} from "@/lib/zalo/oa-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY = 256_000;

function ipHash(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 16);
}

async function record(opts: {
  outcome: string;
  eventName?: string | null;
  oaId?: string | null;
  senderId?: string | null;
  msgId?: string | null;
  bodyBytes?: number | null;
  clientIp?: string;
}) {
  try {
    await prisma.zaloWebhookEvent.create({
      data: {
        outcome: opts.outcome,
        eventName: opts.eventName || null,
        oaId: opts.oaId || null,
        senderId: opts.senderId || null,
        msgId: opts.msgId || null,
        bodyBytes: opts.bodyBytes ?? null,
        ipHash: opts.clientIp ? ipHash(opts.clientIp) : null,
      },
    });
  } catch {
    /* audit must not break webhook ack */
  }
}

/** Health / readiness for Zalo console URL checks. */
export async function GET() {
  const cfg = getZaloServerConfig();
  const hasOaSecret = Boolean(getZaloOaSecretKey());
  const ready = Boolean(cfg.appId && hasOaSecret);
  return NextResponse.json(
    {
      ok: true,
      ready,
      message: ready
        ? "Zalo webhook is ready. Configure this URL on Zalo Developers."
        : !cfg.appId
          ? "Missing ZALO_APP_ID."
          : "Missing ZALO_OA_SECRET_KEY (OA Secret Key from Zalo Developers — not App Secret). Zalo Kiểm tra signs with OA Secret Key; without it POST returns 401.",
      url: zaloWebhookUrl(),
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const clientIp = requestClientIp(request);
  const cfg = getZaloServerConfig();
  const secrets = getZaloWebhookSecrets();

  if (!cfg.appId || secrets.length === 0) {
    await record({ outcome: "NOT_CONFIGURED", clientIp });
    return NextResponse.json(
      { code: "WEBHOOK_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE },
    );
  }

  const limit = await consumeRateLimit({
    scope: "webhook:zalo",
    identity: clientIp,
    limit: 180,
    windowSeconds: 60,
  });
  if (!limit.allowed) {
    await record({ outcome: "RATE_LIMITED", clientIp });
    return NextResponse.json(
      { code: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE },
    );
  }

  const rawBody = Buffer.from(await request.arrayBuffer());
  if (rawBody.byteLength > MAX_BODY) {
    await record({
      outcome: "BODY_TOO_LARGE",
      bodyBytes: rawBody.byteLength,
      clientIp,
    });
    return NextResponse.json(
      { code: "BODY_TOO_LARGE" },
      { status: 413, headers: NO_STORE },
    );
  }

  let payload: OaWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as OaWebhookPayload;
  } catch {
    await record({
      outcome: "INVALID_JSON",
      bodyBytes: rawBody.byteLength,
      clientIp,
    });
    return NextResponse.json(
      { code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE },
    );
  }

  const timestamp =
    request.headers.get("x-zevent-timestamp")?.trim() ||
    String(payload.timestamp || "");
  const signature = request.headers.get("x-zevent-signature");

  if (
    !verifyZaloWebhookSignature({
      rawBody,
      signatureHeader: signature,
      timestamp,
    })
  ) {
    await record({
      outcome: "UNAUTHORIZED",
      eventName: payload.event_name || null,
      oaId: payload.recipient?.id || null,
      bodyBytes: rawBody.byteLength,
      clientIp,
    });
    return NextResponse.json(
      { code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE },
    );
  }

  if (payload.app_id && payload.app_id !== cfg.appId) {
    await record({
      outcome: "APP_MISMATCH",
      eventName: payload.event_name || null,
      bodyBytes: rawBody.byteLength,
      clientIp,
    });
    return NextResponse.json(
      { code: "APP_MISMATCH" },
      { status: 401, headers: NO_STORE },
    );
  }

  const eventName = payload.event_name || null;
  const msgId = payload.message?.msg_id || null;
  const action = parseOaWebhook(payload, cfg.oaId);
  let oaId: string | null = payload.recipient?.id || payload.oa_id || null;
  let senderId: string | null = payload.sender?.id || payload.follower?.id || null;

  try {
    if (action.kind === "ingest") {
      oaId = action.draft.oaId;
      senderId = action.draft.userId;
      await ingestInboundZaloMessage({
        oaId: action.draft.oaId,
        userId: action.draft.userId,
        text: action.draft.text,
        zaloMsgId: msgId,
        timestamp: String(payload.timestamp || timestamp || ""),
        eventName,
        direction: action.draft.direction,
        mediaType: action.draft.mediaType,
        mediaUrl: action.draft.mediaUrl,
        mediaName: action.draft.mediaName,
        mediaSize: action.draft.mediaSize,
        quoteZaloMsgId: action.draft.quoteZaloMsgId,
        payload: action.draft.payload,
        agentName: action.draft.direction === "outbound" ? "OA" : null,
      });
    } else if (action.kind === "seen" || action.kind === "delivered") {
      oaId = action.oaId;
      senderId = action.userId;
      await applyOaMessageReceipt({
        oaId: action.oaId,
        userId: action.userId,
        msgIds: action.msgIds,
        kind: action.kind,
      });
    } else if (action.kind === "react") {
      oaId = action.oaId;
      senderId = action.userId;
      await applyOaReaction({
        oaId: action.oaId,
        userId: action.userId,
        msgId: action.msgId,
        icon: action.icon,
        from: action.from,
      });
    } else if (action.kind === "follow") {
      oaId = action.oaId;
      senderId = action.userId;
      await applyOaFollow(action);
    } else if (action.kind === "chatnow") {
      oaId = action.oaId;
      senderId = action.userId;
      await applyOaChatNow(action);
    } else if (action.kind === "submit_info") {
      oaId = action.oaId;
      senderId = action.userId;
      await applyOaSubmitInfo(action);
    }
  } catch {
    await record({
      outcome: "INGEST_FAILED",
      eventName,
      oaId,
      senderId,
      msgId,
      bodyBytes: rawBody.byteLength,
      clientIp,
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  await record({
    outcome: "ACCEPTED",
    eventName,
    oaId,
    senderId,
    msgId,
    bodyBytes: rawBody.byteLength,
    clientIp,
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
