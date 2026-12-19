import "server-only";
import type { API } from "zca-js";
import type { ZaloDeskConversation } from "@prisma/client";
import { prisma } from "@/lib/db";
import { publishDeskAliasUpdates, publishDeskConversationUpsert } from "./realtime";
import { toConversationDto } from "./store";
import { withSyncTimeout } from "./sync-timeout";

type AliasApi = Pick<API, "getOwnId" | "getAliasListV2" | "getAliasList" | "changeFriendAlias" | "removeFriendAlias">;
type SyncState = { tail: Promise<void>; lastAttempt: number; pending?: Promise<boolean> };

declare global {
  var __deskAliasStates: WeakMap<AliasApi, SyncState> | undefined;
}

// Route handlers and Socket.IO share the same live API instance.
function stateFor(api: AliasApi) {
  const states = globalThis.__deskAliasStates ??= new WeakMap<AliasApi, SyncState>();
  let state = states.get(api);
  if (!state) {
    state = { tail: Promise.resolve(), lastAttempt: 0 };
    states.set(api, state);
  }
  return state;
}

function enqueue<T>(state: SyncState, work: () => Promise<T>) {
  const result = state.tail.then(work);
  state.tail = result.then(() => undefined, () => undefined);
  return result;
}

async function readAliases(api: AliasApi, legacy: boolean) {
  const aliases = new Map<string, string>();
  const size = 100;
  for (let page = 1; page <= 100; page++) {
    const result = await withSyncTimeout(
      legacy ? api.getAliasList(size, page) : api.getAliasListV2(page, size), 6000,
    );
    if (!Array.isArray(result?.items)) throw new Error("INVALID_ALIAS_LIST");
    for (const item of result.items) {
      const id = String(item?.userId ?? "");
      if (!id || typeof item.alias !== "string" || aliases.has(id)) throw new Error("INVALID_ALIAS_PAGE");
      aliases.set(id, item.alias.trim().slice(0, 100));
    }
    const hasMore = "hasMore" in result ? result.hasMore : undefined;
    if (hasMore === false || hasMore === 0) return aliases;
    if (result.items.length < size && !hasMore) return aliases;
    if (!result.items.length) throw new Error("INCOMPLETE_ALIAS_LIST");
  }
  throw new Error("INCOMPLETE_ALIAS_LIST");
}

async function reconcile(accountId: string, api: AliasApi) {
  const ownId = api.getOwnId();
  if (!ownId) throw new Error("NOT_CONNECTED");
  const aliases = await withSyncTimeout(
    readAliases(api, false).catch(() => readAliases(api, true)), 20000,
  );
  const scope = { accountId, threadType: "USER" as const, account: { zaloOwnId: ownId } };
  const rows = await prisma.zaloDeskConversation.findMany({
    where: { ...scope, OR: [{ nickname: { not: null } }, { threadId: { in: [...aliases.keys()] } }] },
    select: { id: true, threadId: true, nickname: true },
  });
  const changes = rows.filter(row => row.nickname !== (aliases.get(row.threadId) || null));
  for (let i = 0; i < changes.length; i += 40) {
    const updated = await prisma.$transaction(changes.slice(i, i + 40).map(row =>
      prisma.zaloDeskConversation.updateManyAndReturn({
        where: { ...scope, id: row.id, threadId: row.threadId, nickname: row.nickname },
        data: { nickname: aliases.get(row.threadId) || null },
      }),
    ));
    await publishDeskAliasUpdates(accountId, updated.flat().map(toConversationDto));
  }
}

export function syncDeskAliases(accountId: string, api: AliasApi, force = false): Promise<boolean> {
  const state = stateFor(api);
  if (!force && state.pending) return state.pending;
  if (!force && Date.now() - state.lastAttempt < 30000) return Promise.resolve(true);
  state.lastAttempt = Date.now();
  const pending = enqueue(state, () => reconcile(accountId, api))
    .then(() => true)
    .catch(() => {
      console.warn("[zalo-desk] alias sync failed");
      return false;
    })
    .finally(() => {
      if (state.pending === pending) state.pending = undefined;
    });
  state.pending = pending;
  return pending;
}

export function saveDeskAlias(api: AliasApi, conversation: ZaloDeskConversation, nickname: string | null) {
  return enqueue(stateFor(api), async () => {
    const { id, accountId, threadId } = conversation;
    const ownId = api.getOwnId();
    if (!ownId) throw new Error("NOT_CONNECTED");
    const where = { id, accountId, threadId, threadType: "USER" as const, account: { zaloOwnId: ownId } };
    await prisma.zaloDeskConversation.findUniqueOrThrow({ where, select: { id: true } });
    await withSyncTimeout(nickname ? api.changeFriendAlias(nickname, threadId) : api.removeFriendAlias(threadId), 8000);
    const row = await prisma.zaloDeskConversation.update({ where, data: { nickname } });
    const dto = toConversationDto(row);
    publishDeskConversationUpsert(dto);
    return dto;
  });
}
