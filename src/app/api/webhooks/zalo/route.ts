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
import { ingestInboundZaloMessage } from "@/lib/zalo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY = 256_000;

type Attachment = {
  type?: string;
  payload?: { url?: string; id?: string };
};

type ZaloWebhookPayload = {
  app_id?: string;
  event_name?: string;
  timestamp?: string;
  sender?: { id?: string };
  recipient?: { id?: string };
  message?: {
    msg_id?: string;
    text?: string;
    attachments?: Attachment[];
  };
};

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

function firstAttachment(
  attachments: Attachment[] | undefined,
  type: string,
): Attachment | null {
  if (!Array.isArray(attachments)) return null;
  return attachments.find((a) => (a.type || "").toLowerCase() === type) || null;
}

function resolveIngest(payload: ZaloWebhookPayload, cfgOaId: string): {
  oaId: string;
  userId: string;
  text: string;
  direction: "inbound" | "outbound";
  mediaType: string | null;
  mediaUrl: string | null;
} | null {
  const eventName = (payload.event_name || "").trim();
  const msg = payload.message;
  if (!msg) return null;

  const sticker = firstAttachment(msg.attachments, "sticker");
  const image = firstAttachment(msg.attachments, "image");
  const stickerUrl = (sticker?.payload?.url || "").trim();
  const imageUrl = (image?.payload?.url || "").trim();

  if (eventName === "user_send_text" || eventName === "oa_send_text") {
    const text = (msg.text || "").trim();
    if (!text) return null;
    if (eventName === "user_send_text") {
      const userId = (payload.sender?.id || "").trim();
      const oaId = (payload.recipient?.id || cfgOaId || "").trim();
      if (!userId || !oaId) return null;
      return {
        oaId,
        userId,
        text,
        direction: "inbound",
        mediaType: null,
        mediaUrl: null,
      };
    }
    const userId = (payload.recipient?.id || "").trim();
    const oaId = (payload.sender?.id || cfgOaId || "").trim();
    if (!userId || !oaId) return null;
    return {
      oaId,
      userId,
      text,
      direction: "outbound",
      mediaType: null,
      mediaUrl: null,
    };
  }

  if (eventName === "user_send_sticker" || eventName === "oa_send_sticker") {
    const inbound = eventName === "user_send_sticker";
    const userId = (
      (inbound ? payload.sender?.id : payload.recipient?.id) || ""
    ).trim();
    const oaId = (
      (inbound ? payload.recipient?.id : payload.sender?.id) ||
      cfgOaId ||
      ""
    ).trim();
    if (!userId || !oaId) return null;
    return {
      oaId,
      userId,
      text: "đã gửi sticker",
      direction: inbound ? "inbound" : "outbound",
      mediaType: "sticker",
      mediaUrl: stickerUrl || null,
    };
  }

  if (eventName === "user_send_image" || eventName === "oa_send_image") {
    const inbound = eventName === "user_send_image";
    const userId = (
      (inbound ? payload.sender?.id : payload.recipient?.id) || ""
    ).trim();
    const oaId = (
      (inbound ? payload.recipient?.id : payload.sender?.id) ||
      cfgOaId ||
      ""
    ).trim();
    if (!userId || !oaId) return null;
    return {
      oaId,
      userId,
      text: "đã gửi ảnh",
      direction: inbound ? "inbound" : "outbound",
      mediaType: "image",
      mediaUrl: imageUrl || null,
    };
  }

  return null;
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

  let payload: ZaloWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as ZaloWebhookPayload;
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
  const ingest = resolveIngest(payload, cfg.oaId);

  if (ingest) {
    try {
      await ingestInboundZaloMessage({
        oaId: ingest.oaId,
        userId: ingest.userId,
        text: ingest.text,
        zaloMsgId: msgId,
        timestamp: String(payload.timestamp || timestamp || ""),
        eventName,
        direction: ingest.direction,
        mediaType: ingest.mediaType,
        mediaUrl: ingest.mediaUrl,
        agentName: ingest.direction === "outbound" ? "OA" : null,
      });
    } catch {
      await record({
        outcome: "INGEST_FAILED",
        eventName,
        oaId: ingest.oaId,
        senderId: ingest.userId,
        msgId,
        bodyBytes: rawBody.byteLength,
        clientIp,
      });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }
  }

  await record({
    outcome: "ACCEPTED",
    eventName,
    oaId: ingest?.oaId || payload.recipient?.id || null,
    senderId: ingest?.userId || payload.sender?.id || null,
    msgId,
    bodyBytes: rawBody.byteLength,
    clientIp,
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
