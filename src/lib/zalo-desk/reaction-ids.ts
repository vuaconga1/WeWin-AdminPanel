import "server-only";
import { ThreadType, type API, type Message, type Reaction } from "zca-js";
import { prisma } from "@/lib/db";
import { withSyncTimeout } from "./sync-timeout";
import { parseDeskMessageMeta } from "./message-meta";

type Pair = { msgId: string; cliMsgId: string };
type Target = { threadId: string; threadType: ThreadType; accountId?: string };
type Reference = Pair & { threadId: string; sender?: string };

// addReaction converts IDs to numbers. Never send a rounded or synthetic ID.
function validId(id: unknown) {
  return (typeof id === "string" || typeof id === "number") &&
    /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id));
}

function pair(global: unknown, client: unknown): Pair | null {
  return validId(global) && validId(client)
    ? { msgId: String(global), cliMsgId: String(client) }
    : null;
}

function messageRefs(messages: Message[], type: ThreadType): Reference[] {
  const refs: Reference[] = [];
  for (const { data, threadId, type: kind } of messages) {
    if (kind !== type) continue;
    const ids = pair(data.msgId, data.cliMsgId);
    if (ids) refs.push({ ...ids, threadId, sender: data.uidFrom });
    const quote = data.quote;
    const quoted = quote && pair(quote.globalMsgId, quote.cliMsgId);
    if (quoted) refs.push({ ...quoted, threadId, sender: quote.ownerId });
  }
  return refs;
}

function reactionRefs(reaction: Reaction): Reference[] {
  // The SDK decodes live content, but old_reactions can still contain JSON.
  let content = reaction.data.content;
  if (typeof content === "string") {
    try { content = JSON.parse(content); } catch { return []; }
  }
  if (!Array.isArray(content?.rMsg)) return [];
  return content.rMsg.flatMap(item => {
    const ids = pair(item?.gMsgID, item?.cMsgID);
    return ids ? [{ ...ids, threadId: reaction.threadId }] : [];
  });
}

function oldReactions(api: API, type: ThreadType) {
  return new Promise<Reference[]>((resolve) => {
    const finish = (refs: Reference[]) => {
      clearTimeout(timer);
      api.listener.off("old_reactions", receive);
      resolve(refs);
    };
    const receive = (items: Reaction[], group: boolean) => {
      if (group !== (type === ThreadType.Group)) return;
      finish(items.filter(item => item.isGroup === group).flatMap(reactionRefs));
    };
    const timer = setTimeout(() => finish([]), 1500);
    api.listener.on("old_reactions", receive);
    try { api.listener.requestOldReactions(type); } catch { finish([]); }
  });
}

// Share account-wide requests only within the same live SDK session. Keep IDs only.
const lookups = new WeakMap<API, Map<string, { until: number; pending: Promise<Reference[]> }>>();

function lookup(api: API, key: string, fetchRefs: () => Promise<Reference[]>) {
  let cache = lookups.get(api);
  if (!cache) {
    cache = new Map();
    lookups.set(api, cache);
  }
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.pending;
  const pending = withSyncTimeout(fetchRefs(), 4000).catch(() => []);
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  cache.set(key, { until: Date.now() + 15_000, pending });
  return pending;
}

// preloadConversations contains only recent previews. Offline messages can still
// supply the original IDs for rows imported from a phone.
async function offlineRefs(api: API, type: ThreadType, accountId?: string) {
  if (typeof api.listener.requestOldMessages !== "function") return [];
  const refs: Reference[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 3; i++) {
    // The listener event has no request ID. Do not compete with reconnect catch-up.
    if (accountId && globalThis.__zaloDeskHistorySync?.has(accountId)) break;
    const page = await new Promise<{ rows: Message[]; more: boolean } | null>(resolve => {
      const finish = (value: { rows: Message[]; more: boolean } | null) => {
        clearTimeout(timer);
        api.listener.off("old_messages", receive);
        resolve(value);
      };
      const receive = (rows: Message[], kind: ThreadType, more?: boolean) => {
        if (kind === type) finish({ rows, more: Boolean(more) });
      };
      const timer = setTimeout(() => finish(null), 1100);
      api.listener.on("old_messages", receive);
      try { api.listener.requestOldMessages(type, cursor); } catch { finish(null); }
    });
    if (!page?.rows.length) break;
    refs.push(...messageRefs(page.rows, type));
    const last = page.rows.at(-1)?.data;
    const next = String(last?.actionId || last?.msgId || "");
    if (!page.more || !next || next === cursor) break;
    cursor = next;
  }
  return refs;
}

async function recentRefs(api: API, { threadId, threadType, accountId }: Target) {
  const group = threadType === ThreadType.Group;
  const [messages, reactions, offline] = await Promise.all([
    lookup(api, group ? `group:${threadId}` : "dm", async () => {
      const rows = group
        ? (await api.getGroupChatHistory(threadId, { count: 100, maxPages: 2 })).groupMsgs
        : (await api.preloadConversations({})).messages;
      return messageRefs(rows, threadType);
    }),
    lookup(api, `reactions:${threadType}`, () => oldReactions(api, threadType)),
    lookup(api, `offline:${threadType}`, () => offlineRefs(api, threadType, accountId)),
  ]);
  return [...messages, ...reactions, ...offline].filter(ref => ref.threadId === threadId);
}

const select = { id: true, conversationId: true, fromId: true, zaloMsgId: true, cliMsgId: true, sentAt: true } as const;
type Row = { id: string; conversationId: string; fromId: string; zaloMsgId: string | null; cliMsgId: string | null };

async function completeIds(row: Row, refs: Reference[]) {
  const client = row.cliMsgId?.startsWith("bak:") ? null : row.cliMsgId;
  if (!row.zaloMsgId && !client) return null;
  const matches = refs.filter(ref =>
    (!row.zaloMsgId || row.zaloMsgId === ref.msgId) &&
    (!client || client === ref.cliMsgId) &&
    (!ref.sender || String(ref.sender) === row.fromId)
  );
  const first = matches[0];
  if (!first || matches.some(m => m.msgId !== first.msgId || m.cliMsgId !== first.cliMsgId)) return null;
  const { msgId, cliMsgId } = first;
  try {
    const result = await prisma.zaloDeskMessage.updateMany({
      where: { id: row.id, conversationId: row.conversationId, zaloMsgId: row.zaloMsgId, cliMsgId: row.cliMsgId },
      data: { zaloMsgId: msgId, cliMsgId },
    });
    if (result.count === 1) return { msgId, cliMsgId };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "P2002")) throw error;
  }
  return null;
}

/** A reaction from the phone also identifies the original message, even for old DMs. */
export async function rememberReactionIds(accountId: string, reaction: Reaction) {
  const refs = reactionRefs(reaction);
  if (!refs.length || !reaction.threadId) return;
  const rows = await prisma.zaloDeskMessage.findMany({
    where: {
      conversation: { accountId, threadId: reaction.threadId, threadType: reaction.isGroup ? "GROUP" : "USER" },
      cliMsgId: { in: refs.map(ref => ref.cliMsgId) },
    },
    select, take: 2,
  });
  if (rows.length === 1 && !rows[0].zaloMsgId) await completeIds(rows[0], refs);
}

export async function resolveDeskReactionIds(api: API, target: Target & { conversationId: string; messageId: string }) {
  const where = { id: target.messageId, conversationId: target.conversationId };
  const row = await prisma.zaloDeskMessage.findFirst({ where, select });
  if (!row) return { ok: false, code: "MESSAGE_NOT_FOUND" } as const;
  const known = pair(row.zaloMsgId, row.cliMsgId);
  if (known) return { ok: true, ...known } as const;
  const missing = { ok: false, code: "MISSING_ZALO_MSG_ID" } as const;
  if (!validId(row.zaloMsgId) && !validId(row.cliMsgId)) return missing;
  if (!row.zaloMsgId && await prisma.zaloDeskMessage.findFirst({
    where: { conversationId: row.conversationId, cliMsgId: row.cliMsgId, id: { not: row.id } },
    select: { id: true },
  })) return missing;
  // Incoming quotes can outlive the limited SDK history. Use only a verified
  // pair, never a client-supplied outbound quote or a match on text alone.
  const replies = await prisma.zaloDeskMessage.findMany({
    where: { conversationId: row.conversationId, sentAt: { gte: row.sentAt }, direction: "IN" },
    orderBy: { sentAt: "asc" },
    select: { meta: true },
    take: 100,
  });
  const quotes = replies.flatMap(reply => {
    const quote = parseDeskMessageMeta(reply.meta)?.quote;
    const ids = quote && pair(quote.zaloMsgId, quote.cliMsgId);
    return ids && quote.fromId === row.fromId ? [{ ...ids, threadId: target.threadId, sender: quote.fromId }] : [];
  });
  const local = await completeIds(row, quotes);
  if (local) return { ok: true, ...local } as const;
  const refs = await recentRefs(api, target);
  const repaired = await completeIds(row, refs);
  if (repaired) return { ok: true, ...repaired } as const;
  // A concurrent live echo or sync may already have filled the missing ID.
  const current = await prisma.zaloDeskMessage.findFirst({ where, select });
  const ids = current && pair(current.zaloMsgId, current.cliMsgId);
  return ids ? { ok: true, ...ids } as const : missing;
}
