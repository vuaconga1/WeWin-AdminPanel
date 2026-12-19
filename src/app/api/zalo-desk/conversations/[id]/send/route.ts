import { NextResponse } from "next/server";
import { TextStyle, ThreadType, type API, type Style } from "zca-js";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { checkSendRateLimit } from "@/lib/zalo-desk/rate-limit";
import { sendTextBodySchema } from "@/lib/zalo-desk/schemas";
import {
  splitDeskTextMessage,
  trimDeskSendPayload,
} from "@/lib/zalo-desk/split-text";
import type { DeskStyleRange } from "@/lib/zalo-desk/text-styles";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { recordOutboundMessage } from "@/lib/zalo-desk/store";
import { ZaloDeskThreadType } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

type QuotePayload = {
  content: string;
  msgType: string;
  propertyExt: undefined;
  uidFrom: string;
  msgId: string;
  cliMsgId: string;
  ts: string;
  ttl: number;
};

function zaloStyles(styles: DeskStyleRange[]): Style[] {
  return styles.map((style) =>
    style.st === "ind_$"
      ? { start: style.start, len: style.len, st: TextStyle.Indent, indentSize: style.indentSize ?? 1 }
      : { start: style.start, len: style.len, st: style.st as Exclude<TextStyle, TextStyle.Indent> },
  );
}

function messageIds(result: unknown): { zaloMsgId: string | null; cliMsgId: string | null } {
  const row = result && typeof result === "object" ? (result as Record<string, unknown>) : null;
  const message =
    row?.message && typeof row.message === "object"
      ? (row.message as Record<string, unknown>)
      : null;
  const zaloMsgId =
    message?.msgId != null
      ? String(message.msgId)
      : row?.msgId != null
        ? String(row.msgId)
        : null;
  const cliMsgIdRaw = message?.cliMsgId ?? row?.cliMsgId ?? message?.clientId ?? null;
  const cliMsgId =
    cliMsgIdRaw != null && String(cliMsgIdRaw).trim() ? String(cliMsgIdRaw).trim() : null;
  return { zaloMsgId, cliMsgId };
}

async function sendChunk(input: {
  api: API;
  threadId: string;
  threadType: ThreadType;
  text: string;
  mentions?: { uid: string; pos: number; len: number }[];
  styles: DeskStyleRange[];
  quote?: QuotePayload;
}) {
  const styles = zaloStyles(input.styles);
  const messagePayload =
    input.mentions?.length || input.quote || styles.length
      ? {
          msg: input.text,
          ...(input.mentions?.length ? { mentions: input.mentions } : {}),
          ...(styles.length ? { styles } : {}),
          ...(input.quote ? { quote: input.quote } : {}),
        }
      : input.text;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return input.api.sendMessage(messagePayload as any, input.threadId, input.threadType);
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("create");
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = sendTextBodySchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  if (parsed.data.mentions?.length && conversation.threadType !== ZaloDeskThreadType.GROUP) {
    return jsonError("GROUP_ONLY", 400);
  }

  let api = getLiveApi(conversation.accountId);
  if (!api) {
    await restoreAccount(conversation.accountId);
    api = getLiveApi(conversation.accountId);
  }
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);

  const threadType =
    conversation.threadType === ZaloDeskThreadType.GROUP
      ? ThreadType.Group
      : ThreadType.User;

  const prepared = trimDeskSendPayload(
    parsed.data.text,
    (parsed.data.styles ?? []) as DeskStyleRange[],
    parsed.data.mentions ?? [],
  );
  if (!prepared.text) return jsonError("INVALID_BODY", 400);

  let chunks;
  try {
    chunks = splitDeskTextMessage(prepared.text, prepared.styles, prepared.mentions);
  } catch (err) {
    const code = err instanceof Error ? err.message : "TEXT_TOO_LONG";
    return jsonError(code === "TEXT_TOO_LONG" ? "TEXT_TOO_LONG" : "INVALID_BODY", 400);
  }
  if (chunks.length === 0) return jsonError("INVALID_BODY", 400);

  const quote = parsed.data.quote
    ? {
        content: parsed.data.quote.body,
        msgType: "webchat",
        propertyExt: undefined,
        uidFrom: parsed.data.quote.fromId,
        msgId: parsed.data.quote.msgId,
        cliMsgId: parsed.data.quote.cliMsgId,
        ts: String(Date.parse(parsed.data.quote.sentAt) || Date.now()),
        ttl: 0,
      }
    : undefined;

  const sent: Array<{ message: unknown; conversation: unknown }> = [];
  let awaitingSync = false;

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index]!;
    const rate = checkSendRateLimit(conversation.accountId);
    if (rate) {
      return jsonError(rate, 429, {
        messages: sent.map((row) => row.message),
        sentCount: sent.length,
      });
    }

    let acceptedByZalo = false;
    try {
      const result = await sendChunk({
        api,
        threadId: conversation.threadId,
        threadType,
        text: chunk.text,
        mentions: chunk.mentions,
        styles: chunk.styles,
        quote: index === 0 ? quote : undefined,
      });
      acceptedByZalo = true;
      const ids = messageIds(result);
      const recorded = await recordOutboundMessage({
        conversationId: conversation.id,
        fromId: api.getOwnId() ?? "self",
        fromName: auth.user.fullName || auth.user.username,
        sentByUserId: auth.user.id,
        body: chunk.text,
        zaloMsgId: ids.zaloMsgId,
        cliMsgId: ids.cliMsgId,
        meta:
          (index === 0 && parsed.data.quote) || chunk.styles.length
            ? {
                ...(index === 0 && parsed.data.quote
                  ? {
                      quote: {
                        zaloMsgId: parsed.data.quote.msgId,
                        cliMsgId: parsed.data.quote.cliMsgId,
                        fromId: parsed.data.quote.fromId,
                        body: parsed.data.quote.body,
                      },
                    }
                  : {}),
                ...(chunk.styles.length ? { styles: chunk.styles } : {}),
              }
            : null,
      });
      sent.push(recorded);
    } catch (err) {
      if (acceptedByZalo) {
        console.error(
          "[zalo-desk] could not record accepted text message",
          err instanceof Error ? err.name : err,
        );
        awaitingSync = true;
        continue;
      }
      if (await retireRejectedSession(conversation.accountId, api, err)) {
        return jsonError("ZALO_SESSION_EXPIRED", 409, {
          messages: sent.map((row) => row.message),
          sentCount: sent.length,
        });
      }
      const message = err instanceof Error ? err.message : "SEND_FAILED";
      return jsonError("SEND_FAILED", 502, {
        message,
        messages: sent.map((row) => row.message),
        sentCount: sent.length,
        remainingText: chunks
          .slice(index)
          .map((row) => row.text)
          .join(""),
      });
    }

    if (index < chunks.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  const last = sent[sent.length - 1];
  if (awaitingSync && sent.length === 0) {
    return NextResponse.json(
      { ok: true, code: "SENT_AWAITING_SYNC", messages: [] },
      { status: 202, headers: NO_STORE },
    );
  }
  if (!last) {
    return NextResponse.json(
      { ok: true, code: "SENT_AWAITING_SYNC", messages: [] },
      { status: 202, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      ...last,
      messages: sent.map((row) => row.message),
      ...(awaitingSync ? { code: "SENT_AWAITING_SYNC" } : {}),
    },
    { status: awaitingSync ? 202 : 200, headers: NO_STORE },
  );
}
