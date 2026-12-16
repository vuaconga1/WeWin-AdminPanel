import "server-only";
import { BoardType, type API, type PollDetail } from "zca-js";
import type { DeskPoll } from "./polls";
import { withSyncTimeout } from "./sync-timeout";

function millis(value: number) {
  return value > 0 ? value * (value < 1e11 ? 1000 : 1) : 0;
}

function enabled(value: unknown) {
  return value === true || value === 1 || value === "1" || value === "true";
}

export function toDeskPoll(raw: PollDetail): DeskPoll | null {
  const id = Number(raw?.poll_id);
  if (!Number.isSafeInteger(id) || id <= 0 || !Array.isArray(raw.options)) return null;
  const expires = millis(raw.expired_time);
  const closed = enabled(raw.closed) || (expires > 0 && expires <= Date.now());
  const joined = enabled(raw.joined) || raw.options.some(o => enabled(o.voted));
  const hideResults = enabled(raw.is_hide_vote_preview) && !joined && !closed;
  const options = new Map<number, DeskPoll["options"][number]>();
  for (const option of raw.options) {
    const optionId = Number(option.option_id);
    if (!Number.isSafeInteger(optionId) || optionId < 0) continue;
    options.set(optionId, {
      optionId, content: String(option.content ?? ""), voted: enabled(option.voted),
      votes: hideResults ? 0 : Math.max(0, Number(option.votes) || 0),
    });
  }
  return {
    id, closed, hideResults, createdAt: millis(raw.created_time),
    question: String(raw.question || "").trim() || "Bình chọn",
    anonymous: enabled(raw.is_anonymous),
    allowMultiChoices: enabled(raw.allow_multi_choices),
    numVote: hideResults ? 0 : Math.max(0, Number(raw.num_vote) || 0),
    options: [...options.values()],
  };
}

type Board = Awaited<ReturnType<API["getListBoard"]>>;
export function boardPolls(board: Board) {
  const polls = new Map<number, DeskPoll>();
  for (const item of board.items ?? []) {
    if (Number(item.boardType) !== BoardType.Poll || !item.data || !("poll_id" in item.data)) continue;
    const poll = toDeskPoll(item.data);
    if (poll) polls.set(poll.id, poll);
  }
  return [...polls.values()];
}

// Share concurrent sidebar and timeline reads only within the same live login.
const pending = new WeakMap<API, Map<string, Promise<Board>>>();
export function groupBoard(api: API, threadId: string) {
  const requests = pending.get(api) ?? new Map<string, Promise<Board>>();
  pending.set(api, requests);
  const existing = requests.get(threadId);
  if (existing) return existing;
  const request = withSyncTimeout(api.getListBoard({ page: 1, count: 40 }, threadId), 5000)
    .finally(() => requests.delete(threadId));
  requests.set(threadId, request);
  return request;
}

export async function voteInGroup(api: API, threadId: string, pollId: number, optionIds: number[]) {
  // The SDK vote endpoint takes only a global ID. Establish membership first.
  const poll = boardPolls(await groupBoard(api, threadId)).find(p => p.id === pollId);
  if (!poll || poll.closed || (!poll.allowMultiChoices && optionIds.length > 1) ||
      new Set(optionIds).size !== optionIds.length ||
      optionIds.some(id => !poll.options.some(o => o.optionId === id))) return null;
  await withSyncTimeout(api.votePoll(pollId, optionIds), 8000);
  const detail = await withSyncTimeout(api.getPollDetail(pollId), 4000).catch(() => null);
  return { poll: detail && Number(detail.poll_id) === pollId ? toDeskPoll(detail) : null };
}
