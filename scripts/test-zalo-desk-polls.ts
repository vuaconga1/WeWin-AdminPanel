// node --conditions=react-server --import tsx scripts/test-zalo-desk-polls.ts
import assert from "node:assert/strict";
import { BoardType, type API, type PollDetail } from "zca-js";
import { boardPolls, groupBoard, toDeskPoll, voteInGroup } from "../src/lib/zalo-desk/group-board";
import { parseDeskMessageContent } from "../src/lib/zalo-desk/media-parse";
import { pollTimeline } from "../src/lib/zalo-desk/polls";
import { conversationActionBodySchema } from "../src/lib/zalo-desk/schemas";
import type { ZaloDeskMessageDto } from "../src/lib/zalo-desk/realtime-events";

const question = "CHRISTMAS PARTY 17/12";
const raw: PollDetail = {
  poll_id: 17, question, created_time: 1_700_000_000, creator: "123", updated_time: 0,
  allow_multi_choices: true, allow_add_new_option: false, closed: false, expired_time: 0,
  is_anonymous: true, is_hide_vote_preview: true, joined: false, poll_type: 0, num_vote: 4,
  options: ["Có", "Không"].map((content, option_id) => ({
    content, option_id, votes: 2, voted: false, voters: ["secret"],
  })),
};
const item = { boardType: BoardType.Poll, data: raw };
const [poll] = boardPolls({ items: [item, item], count: 2 });
assert.equal(poll.numVote, 0);
assert.equal(poll.options[0].votes, 0);
assert.equal(JSON.stringify(poll).includes("secret"), false);
assert.equal(toDeskPoll({ ...raw, joined: true })?.numVote, 4);
assert.equal(toDeskPoll({ ...raw, expired_time: 1700000001 })?.closed, true);
assert.equal(toDeskPoll({ ...raw, poll_id: Number.NaN }), null);
assert.equal(poll.createdAt, 1700000000000);

const notice = (body: string, id = "1") => ({
  body, id, sentAt: "2026-12-16T08:00:00.000Z", mediaType: null,
} as ZaloDeskMessageDto);
const messages = [
  notice("An tạo cuộc bình chọn mới: " + question),
  notice("Bạn tham gia cuộc bình chọn: " + question.toLowerCase(), "2"),
  notice("Tin nhắn thường", "3"),
];
const rows = pollTimeline(messages, [poll]);
assert.equal(rows.length, 2);
assert.deepEqual(rows[0], { poll, notices: messages.slice(0, 2) });
assert.deepEqual(rows[1], { message: messages[2] });
assert.equal(pollTimeline(messages, []).length, 3);
const duplicate = { ...poll, id: 18 };
assert.equal(pollTimeline(messages, [poll, duplicate]).length, 3);
const live = parseDeskMessageContent({
  msgType: "group.poll",
  content: { params: JSON.stringify({ pollId: 17, title: question }) },
});
const msg = notice(live.body);
assert.deepEqual(pollTimeline([msg], [poll, duplicate]), [{ poll, notices: [msg] }]);
assert.equal(pollTimeline([notice(question)], [poll]).length, 1);
assert.deepEqual(pollTimeline([notice(question)], [poll])[0], { message: notice(question) });
assert.ok(conversationActionBodySchema.safeParse({ action: "votePoll", pollId: 17, optionIds: [] }).success);

async function run() {
  const votes: number[][] = [];
  let reads = 0;
  const api = {
    async getListBoard(_: unknown, group: string) {
      reads++;
      return { items: group === "allowed" ? [item] : [], count: 1 };
    },
    async votePoll(id: number, choices: number[]) {
      assert.equal(id, raw.poll_id);
      votes.push(choices);
    },
    async getPollDetail() { return { ...raw, joined: true }; },
  } as unknown as API;
  await Promise.all([groupBoard(api, "allowed"), groupBoard(api, "allowed")]);
  assert.equal(reads, 1);
  assert.equal(await voteInGroup(api, "wrong", 17, [0]), null);
  assert.equal(await voteInGroup(api, "allowed", 18, [0]), null);
  assert.equal(await voteInGroup(api, "allowed", 17, [3]), null);
  assert.equal(await voteInGroup(api, "allowed", 17, [0, 0]), null);
  assert.equal((await voteInGroup(api, "allowed", 17, [0, 1]))?.poll?.numVote, 4);
  await voteInGroup(api, "allowed", 17, []);
  raw.allow_multi_choices = false;
  assert.equal(await voteInGroup(api, "allowed", 17, [0, 1]), null);
  await voteInGroup(api, "allowed", 17, [1]);
  raw.closed = true;
  assert.equal(await voteInGroup(api, "allowed", 17, [1]), null);
  assert.deepEqual(votes, [[0, 1], [], [1]]);
  console.log("Desk poll tests passed");
}
void run();
