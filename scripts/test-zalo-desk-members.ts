// node --conditions=react-server --import tsx scripts/test-zalo-desk-members.ts
import assert from "node:assert/strict";
import type { API } from "zca-js";
import { fetchGroupDetail } from "../src/lib/zalo-desk/profile";

async function testMembers() {
  const ids = Array.from({ length: 20 }, (_, n) => String(n + 1));
  const preview = ids.slice(0, 10).map(id => ({ id, dName: "Member " + id }));
  const api = {
    getOwnId: () => ids[0],
    getGroupInfoV2: async () => ({ currentMems: preview, totalMember: 20 }),
    getGroupInfo: async () => ({ gridInfoMap: { group: { memVerList: ids.map(id => id + "_0") } } }),
    getGroupMembersInfo: async (batch: string[]) => ({
      profiles: Object.fromEntries(batch.slice(0, -1).map(id => [id + "_0", { displayName: "Member " + id }])),
    }),
    getUserInfo: async (batch: string[]) => ({
      changed_profiles: Object.fromEntries(batch.map(id => [id, { displayName: "Member " + id }])),
    }),
  };
  const group = await fetchGroupDetail(api as unknown as API, "group");
  assert.deepEqual(group?.members.map(m => m.displayName), ids.map(id => "Member " + id));
  assert.equal(group?.hasMoreMembers, false);
  const paged = { ...api, getGroupInfoV2: async () => ({ currentMems: preview, memberIds: ids, totalMember: 20 }) };
  const page = await fetchGroupDetail(paged as unknown as API, "group", { memberPage: 2, memberLimit: 10 });
  assert.deepEqual(page?.members.map(m => m.id), ids.slice(10));
  const short = { ...api, getGroupInfo: async () => { throw new Error("unavailable"); } };
  assert.equal((await fetchGroupDetail(short as unknown as API, "group"))?.hasMoreMembers, true);
  console.log("Group preview, profile fallback and pagination passed.");
}

void testMembers();
