import assert from "node:assert/strict";
import type { API } from "zca-js";
import {
  allowDeskAction,
  lockFriendAction,
  foldName,
  friendDirectory,
  friendRequests,
  invalidateDirectory,
  readRelation,
  relationship,
} from "../src/lib/zalo-desk/friend-service";

async function main() {
  let reads = 0;
  let state = { is_friend: 0, is_requested: 0, is_requesting: 1 };
  const fake = {
    getOwnId: () => "100",
    getAllFriends: async () => {
      reads++;
      return [{ userId: "201", displayName: "Đặng Hà" }];
    },
    getFriendRequestStatus: async () => state,
    getSentFriendRequest: async () => {
      throw Object.assign(new Error("empty"), { code: 112 });
    },
    getFriendRecommendations: async () => ({
      recommItems: [
        { dataInfo: { userId: "200", recommType: 1 } },
        {
          dataInfo: { userId: "201", recommType: 2, displayName: "Hà", recommInfo: { message: "Chào" } },
        },
      ],
    }),
  };
  const api = fake as unknown as API;
  assert.equal(await relationship(api, "100"), "self");
  assert.equal(await readRelation(api, "201"), "received");
  state = { is_friend: 1, is_requested: 0, is_requesting: 0 };
  assert.equal(await readRelation(api, "201"), "received");
  assert.equal(await relationship(api, "201"), "friend");
  invalidateDirectory(api);
  assert.equal(await readRelation(api, "201"), "friend");
  const lists = await friendRequests(api);
  assert.deepEqual(lists.sent, []);
  assert.deepEqual(lists.received, [{ id: "201", name: "Hà", message: "Chào" }]);
  const [first, second] = await Promise.all([friendDirectory(api), friendDirectory(api)]);
  assert.equal(first, second);
  assert.equal(foldName(first[0].displayName), "dang ha");
  assert.equal(reads, 1);
  const release = lockFriendAction(api, "201");
  assert.ok(release);
  assert.equal(lockFriendAction(api, "201"), null);
  release();
  assert.ok(lockFriendAction(api, "201"));
  const another = { ...fake } as unknown as API;
  await friendDirectory(another);
  assert.equal(reads, 2);
  assert.equal(allowDeskAction(api, "invite-201", 1, 30000), true);
  assert.equal(allowDeskAction(api, "invite-201", 1, 30000), false);
  assert.equal(allowDeskAction(another, "invite-201", 1, 30000), true);
  console.log(
    "Desk friend status, request filters, cache isolation and duplicate action checks passed.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
