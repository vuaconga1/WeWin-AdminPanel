// Run only against a disposable localhost database after migrations.
import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { POST } from "../../src/app/api/internal/class-web/[op]/route";
import { prisma } from "../../src/lib/db";
import { connector } from "../../src/server/class-web/connector";
import {
  change,
  detail,
  listClasses,
  status,
  calendar,
  history as savedHistory,
} from "../../src/server/class-web/classes";
import { dayVN } from "../../src/lib/class-web";

async function check() {
  const url = new URL(process.env.DATABASE_URL || "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "56671");
  assert.equal(url.username, "classweb");
  assert.equal(await prisma.adminUser.count(), 0, "Requires a fresh empty QA database");
  // SEND is enabled only in this disposable DB test, never inherited by production.
  process.env.CLASS_WEB_MAX_MODE = "SEND";
  delete process.env.CLASS_WEB_PRELOAD_NTL;
  const [teacher, ta, other, admin] = await Promise.all(
    (["TEACHER", "TA", "TEACHER", "ADMIN"] as const).map((role, i) =>
      prisma.adminUser.create({
        data: {
          id: "demo" + i,
          role,
          fullName: ["Trần An", "Lê Bình", "Đỗ Chi", "Quản trị"][i],
          username: "teacher" + i,
          email: "test" + i + "@example.invalid",
          passwordHash: "!",
        },
      }),
    ),
  );
  const roster = [
    { name: "Học viên mẫu", code: "HV01" },
    { name: "Học viên khác", code: "HV02" },
  ];
  const mock = {
    name: "STARTERS A",
    code: "WW00001",
    profileId: "A".repeat(30),
    availability: "active",
    teacher: "Trần An",
    schedule: "T4 17:30 - 19:00",
    roster,
  };
  const staff = [
    { name: "Trần An", role: "GV1" },
    { name: "Lê Bình", role: "TA" },
  ];
  const id = "NTL-WW00001",
    unit = "D:" + dayVN();
  const call = (op: string, data: unknown, nonce = randomUUID()) =>
    connector("NTL", nonce, op, data) as Promise<any>;
  for (const branch of ["NTL", "XVNT"]) {
    const c = { ...mock, profileId: (branch === "NTL" ? "A" : "B").repeat(30) };
    await prisma.weWinAcademicSnapshot.create({
      data: {
        branch,
        profileId: "",
        section: "directory",
        period: "",
        observedAt: new Date(),
        dataAt: new Date(),
        status: "ok",
        payload: [c],
      },
    });
    const assigned =
      branch === "NTL"
        ? staff
        : [
            { name: "Trần An", role: "TA" },
            { name: "Lê Bình", role: "GV2" },
          ];
    await connector(branch, randomUUID(), "sync", {
      mode: "SEND",
      at: Date.now(),
      classes: [{ ...c, staff: assigned }],
    });
  }
  assert.equal((await listClasses(teacher)).rows.length, 2);
  const before = await prisma.classAssignment.findUniqueOrThrow({ where: { id } });
  const pilot = { at: Date.now() + 1, mode: "READ_ONLY", scope: [mock.code], bootstrap: true };
  const mismatch = [{ ...mock, staff, profileId: "Z".repeat(30) }];
  await assert.rejects(call("pilot", { ...pilot, classes: mismatch }));
  await assert.rejects(call("sync", { at: pilot.at, mode: pilot.mode, classes: mismatch }));
  await assert.rejects(call("pilot", { ...pilot, classes: [] }));
  assert.deepEqual(await prisma.classAssignment.findUniqueOrThrow({ where: { id } }), before);
  const sibling = "NTL-WW00002";
  await prisma.classAssignment.create({
    data: {
      ...before,
      id: sibling,
      code: "WW00002",
      profileId: "C".repeat(30),
      staff,
      grants: {},
      snapshot: undefined,
    },
  });
  await call("pilot", { ...pilot, classes: [{ ...mock, staff }] });
  assert.ok((await prisma.classAssignment.findUniqueOrThrow({ where: { id: sibling } })).active);
  await call("sync", { at: Date.now() + 2, mode: "SEND", classes: [{ ...mock, staff }] });
  assert.equal(
    (await prisma.classAssignment.findUniqueOrThrow({ where: { id: sibling } })).active,
    false,
  );
  const extra = await prisma.adminUser.create({
    data: {
      id: "duplicate",
      username: "collision",
      fullName: "TRẦN AN",
      email: "collision@example.invalid",
      role: "TA",
      passwordHash: "!",
    },
  });
  assert.equal((await listClasses(teacher)).rows.length, 0);
  await assert.rejects(detail(extra, id));
  await assert.rejects(detail(teacher, id));
  await prisma.teachingIdentity.create({
    data: { name: "TRẦN AN", scope: id, userId: teacher.id, assignedBy: admin.id },
  });
  assert.equal((await listClasses(teacher)).rows.length, 1);
  await prisma.teachingIdentity.create({
    data: { name: "TRẦN AN", scope: "*", userId: teacher.id, assignedBy: admin.id },
  });
  assert.equal((await listClasses(teacher)).rows.length, 2);
  assert.equal((await listClasses(extra)).rows.length, 0);
  assert.deepEqual((await listClasses(ta)).rows.flatMap((r) => r.roles).sort(), ["GV2", "TA"]);
  await assert.rejects(detail(other, id));
  await detail(ta, id);
  const nonce = randomUUID(),
    read = await call("claim", { mode: "SEND" }, nonce);
  assert.equal(read.kind, "READ");
  await assert.rejects(call("claim", { mode: "SEND" }, nonce));
  const board = {
    cycle: "test",
    members: ["HV01"],
    excluded: ["HV02"],
    attendance: ["Đúng giờ", "Vắng"],
    feedback: ["Nghe", "Nói", "Đọc", "Bài tập", "Tham gia", "Hướng cải thiện", "Tổng quan"],
    tests: [{ label: "Mock 1", skills: ["L", "R", "W", "S"], id: "mock1" }],
    values: { [unit + ":lesson:0"]: "Test" } as Record<string, string>,
    dailyRequired: false,
    zalo: true,
  };
  const finish = (j: any, extra: unknown) =>
    call("result", { job: j.job, lease: j.lease, ...(extra as object) });
  await finish(read, { board });
  // Both campuses can write through the same signed protocol, without granting publication.
  process.env.CLASS_WEB_MAX_MODE="WRITE";
  for (const branch of ["NTL","XVNT"]) {
    const classId=branch+"-"+mock.code;
    const entry=await prisma.classAssignment.findUniqueOrThrow({where:{id:classId}});
    const run=(op:string,body:unknown)=>connector(branch,randomUUID(),op,body) as Promise<any>;
    const config={mode:"WRITE"};
    await run("sync",{...config,at:Date.now(),classes:[entry]});
    if(branch==="XVNT"){
      await detail(teacher,classId);
      const initial=await run("claim",config);
      assert.equal(initial.kind,"READ");
      await run("result",{job:initial.job,lease:initial.lease,board});
    }
    const active=await detail(teacher,classId);
    assert.equal(active.canEdit,true);
    assert.equal(active.canPublish,false);
    assert.equal(active.roster.length,1);
    assert.deepEqual(active.board?.excluded,[]);
    assert.equal((await detail(admin,classId)).roster.length,2);
    assert.equal((await detail(ta,classId)).canEdit,true);
    const edits={cycle:board.cycle,unit,changes:[
      {key:unit+":daily:HV01",base:"",value:"4,5/9"},
      {key:unit+":lesson:3",base:"",value:"Ôn bài"},
    ]};
    await assert.rejects(change(other,classId,"draft",edits),{status:403});
    await assert.rejects(change(teacher,classId,"draft",{...edits,changes:[
      {key:unit+":daily:HV02",base:"",value:"8/10"},
    ]}),{status:400});
    await change(teacher,classId,"draft",edits);
    await change(ta,classId,"draft",{cycle:board.cycle,unit:"T:mock1",changes:[
      {key:"T:mock1:0:HV01",base:"",value:"4.5/9"},
      {key:"F:H:HV01",base:"",value:"Luyện nghe"},
      {key:"F:I:HV01",base:"",value:"Có tiến bộ"},
    ]});
    const write=await run("claim",config);
    assert.equal(write.kind,"WRITE");
    assert.equal(write.actors.length,2);
    assert.equal(write.profileId,entry.profileId);
    // Editing while Connector WRITE is RUNNING must return retryable 409 so UI keeps local draft smoothly.
    await assert.rejects(
      change(teacher,classId,"draft",{cycle:board.cycle,unit,changes:[{key:unit+":lesson:4",base:"",value:"Tài liệu"}]}),
      (err: { status?: number; retryable?: boolean }) => err.status === 409 && err.retryable === true,
    );
    const values={...board.values};
    for(const [k,p] of Object.entries(write.patches))values[k]=(p as {value:string}).value;
    await run("result",{job:write.job,lease:write.lease,board:{...board,values}});
    const done=await detail(ta,classId);
    assert.equal(done.drafts.length,0);
    assert.equal(done.board?.values[unit+":lesson:3"],"Ôn bài");
    assert.equal(done.board?.values["T:mock1:0:HV01"],"4.5/9");
    for(const action of ["preview","publish"])
      await assert.rejects(change(teacher,classId,action,{cycle:board.cycle,unit}),{status:403});
    assert.equal(await prisma.classPublication.count({where:{classId}}),0);
    assert.equal((await run("claim",config)).job,null);
  }
  // Cross-month draft without live column must be refused even after manager unlock.
  await change(admin,id,"unlock",{cycle:board.cycle,unit:"D:2025-04-03",reason:"Cross-month test"});
  await assert.rejects(
    change(admin,id,"draft",{cycle:board.cycle,unit:"D:2025-04-03",changes:[{key:"D:2025-04-03:lesson:0",base:"",value:"Cũ"}]}),
    /tháng trước|lưu trữ/,
  );
  // REVIEW issue cleanup: discard clears WRITE REVIEW issue, but NEVER swallows a PUBLISH REVIEW issue.
  await prisma.classSyncJob.create({
    data:{branch:"NTL",classId:id,actor:teacher.id,kind:"WRITE",state:"REVIEW",payload:{cycle:board.cycle}},
  });
  await prisma.classAssignment.update({where:{id},data:{issue:"Lỗi ghi nháp cũ"}});
  await change(admin,id,"discard",{cycle:board.cycle,unit,reason:"Đã đối soát WRITE"});
  assert.equal((await prisma.classAssignment.findUniqueOrThrow({where:{id}})).issue,null);
  assert.equal(await prisma.classSyncJob.count({where:{classId:id,kind:"WRITE",state:"REVIEW"}}),0);
  const pubReview=await prisma.classSyncJob.create({
    data:{branch:"NTL",classId:id,actor:teacher.id,kind:"PUBLISH",state:"REVIEW",payload:{issue:"Cần đối soát lượt phát hành"}},
  });
  await prisma.classAssignment.update({where:{id},data:{issue:"Cần đối soát lượt phát hành"}});
  // Regression: when PUBLISH is in REVIEW, a failed WRITE and subsequent discard must NEVER overwrite the PUBLISH message with the old WRITE error.
  await change(teacher,id,"draft",{cycle:board.cycle,unit,changes:[{key:unit+":lesson:4",base:"",value:"Tài liệu lỗi"}]});
  const failedWrite=await call("claim",{mode:"WRITE"});
  assert.equal(failedWrite.kind,"WRITE");
  await finish(failedWrite,{board:(await prisma.classAssignment.findUniqueOrThrow({where:{id}})).snapshot as typeof board,error:"Sheet đã thay đổi, cần đối chiếu."});
  const combinedIssue=(await prisma.classAssignment.findUniqueOrThrow({where:{id}})).issue||"";
  assert.match(combinedIssue,/Cần đối soát lượt phát hành/);
  assert.match(combinedIssue,/Sheet đã thay đổi/);
  await change(admin,id,"discard",{cycle:board.cycle,unit,reason:"Bỏ nháp lỗi WRITE, giữ nguyên thông báo PUBLISH"});
  assert.equal((await prisma.classAssignment.findUniqueOrThrow({where:{id}})).issue,"Cần đối soát lượt phát hành");
  // Fresh READ after failed WRITE restores dataAt without clearing the open PUBLISH REVIEW issue.
  const reread=await call("claim",{mode:"WRITE"});
  assert.equal(reread.kind,"READ");
  const curSnap=(await prisma.classAssignment.findUniqueOrThrow({where:{id}})).snapshot as typeof board;
  await finish(reread,{board:curSnap});
  assert.equal((await prisma.classAssignment.findUniqueOrThrow({where:{id}})).issue,"Cần đối soát lượt phát hành");
  // Even a subsequent successful WRITE must not wipe an open PUBLISH REVIEW issue.
  await change(teacher,id,"draft",{cycle:board.cycle,unit,changes:[{key:unit+":lesson:5",base:"",value:"Ghi chú"}]});
  const writeDuringPubReview=await call("claim",{mode:"WRITE"});
  assert.equal(writeDuringPubReview.kind,"WRITE");
  await finish(writeDuringPubReview,{board:{...curSnap,values:{...curSnap.values,[unit+":lesson:5"]:"Ghi chú"}}});
  assert.equal((await prisma.classAssignment.findUniqueOrThrow({where:{id}})).issue,"Cần đối soát lượt phát hành");
  await prisma.classSyncJob.update({where:{id:pubReview.id},data:{state:"DONE"}});
  await prisma.classAssignment.update({where:{id},data:{issue:null}});
  console.log("PASS: WRITE for assigned GV/TA on NTL + XVNT, five fields, review isolation, no publication");
  process.env.CLASS_WEB_MAX_MODE="SEND";
  await assert.rejects(change(teacher,id,"preview",{cycle:board.cycle,unit}),{status:403});
  await call("sync",{mode:"SEND",at:Date.now(),classes:[{...mock,staff}]});
  const ntl = async () => (await listClasses(ta)).rows.find((c) => c.id === id)!;
  assert.equal((await ntl()).pendingAttendance, 1);
  assert.equal((await ntl()).hasLesson, true);
  for (const valid of [false, true]) {
    const values = { [unit + ":lesson:0"]: "#REF!", [unit + ":lesson:1"]: valid ? "Test" : "" };
    await prisma.classAssignment.update({ where: { id }, data: { snapshot: { ...board, values } } });
    assert.equal((await ntl()).hasLesson, valid);
  }
  await prisma.classAssignment.update({ where: { id }, data: { snapshot: board } });
  const edit = (value: string) => ({
    cycle: "test",
    unit,
    changes: [{ key: unit + ":att:HV01", base: "", value }],
  });
  await change(teacher, id, "draft", edit("Đúng giờ"));
  await assert.rejects(change(ta, id, "draft", edit("Vắng")));
  const job = await call("claim", { mode: "SEND" });
  assert.equal(job.kind, "WRITE");
  board.values[unit + ":att:HV01"] = "Đúng giờ";
  await finish(job, { board });
  await assert.rejects(finish(job, { board }));
  assert.equal((await ntl()).pendingAttendance, 0);
  const req = { cycle: "test", unit };
  const both = await Promise.all(
    [teacher, ta].map(async (user) => ({
      user,
      pre: (await change(user, id, "preview", req)) as {
        token: string;
        skipped: string[];
        excludedCount: number;
        roster: { code: string; name: string }[];
        values: Record<string, string>;
      },
    })),
  );
  // Non-managers must not see raw excluded student codes in preview DTO; only the count.
  assert.deepEqual(both[0].pre.skipped, []);
  assert.equal(both[0].pre.excludedCount, 1);
  assert.deepEqual(both[0].pre.roster, [{ code: "HV01", name: "Học viên mẫu" }]);
  assert.equal(both[0].pre.values[unit + ":att:HV01"], "Đúng giờ");
  const adminPre = (await change(admin, id, "preview", req)) as { skipped: string[]; excludedCount: number };
  assert.deepEqual(adminPre.skipped, ["HV02"]);
  assert.equal(adminPre.excludedCount, 1);
  const race = await Promise.allSettled(
    both.map(({ user, pre }) => change(user, id, "publish", { ...req, token: pre.token })),
  );
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  const pub = await call("claim", { mode: "SEND" });
  assert.equal(pub.kind, "PUBLISH");
  assert.equal(pub.publication.snapshot.roster.length, 1);
  const queued = { channel: "ZALO", recipient: "HV01:PH1", state: "QUEUED", detail: "hash" };
  await finish(pub, {
    deliveries: [
      { channel: "STUDENT", recipient: "HV01", state: "DONE", detail: "" },
      { channel: "PORTAL", recipient: "CLASS", state: "FAILED", detail: "temporary" },
    ],
  });
  await prisma.classSyncJob.update({ where: { id: pub.job }, data: { availableAt: new Date() } });
  const again = await call("claim", { mode: "SEND" });
  assert.equal(again.job, pub.job);
  await finish(again, {
    deliveries: [
      { channel: "PORTAL", recipient: "CLASS", state: "DONE", detail: "" },
      { channel: "ATTENDANCE", recipient: "CLASS", state: "DONE", detail: "" },
      queued,
    ],
  });
  await prisma.classSyncJob.update({ where: { id: pub.job }, data: { availableAt: new Date() } });
  const verify = await call("claim", { mode: "SEND" });
  assert.equal(verify.kind, "VERIFY");
  await assert.rejects(finish(verify, { deliveries: [{ ...queued, state: "SENT", detail: "wrong" }] }));
  await finish(verify, { deliveries: [{ ...queued, state: "SENT" }] });
  const history = await status(ta, id, new URLSearchParams());
  assert.equal(history.pub.length, 1);
  assert.ok(history.deliveries.every((d) => d.state === (d.channel === "ZALO" ? "SENT" : "DONE")));
  await assert.rejects(change(ta, id, "unlock", { ...req, reason: "No" }));
  await change(admin, id, "unlock", { ...req, reason: "QA correction" });
  await change(ta, id, "draft", {
    cycle: "test",
    unit: "T:mock1",
    changes: [{ key: "T:mock1:0:HV01", base: "", value: "4,5/9" }],
  });
  await call("sync", { mode: "SEND", at: Date.now(), classes: [{ ...mock, staff: staff.slice(0, 1) }] });
  await assert.rejects(detail(ta, id));
  await call("sync", { mode: "SEND", at: Date.now() + 1, classes: [{ ...mock, staff }] });
  assert.equal(
    await prisma.classSyncJob.count({ where: { classId: id, kind: "WRITE", state: "PENDING" } }),
    0,
  );
  await change(admin, id, "discard", {
    cycle: "test",
    unit: "T:mock1",
    reason: "Review after transfer",
  });
  await prisma.classAssignment.update({
    where: { id },
    data: { dataAt: new Date(0), openedAt: new Date() },
  });
  const broken = await call("claim", { mode: "SEND" });
  assert.equal(broken.kind, "READ");
  await finish(broken, { error: "Unavailable" });
  const stale = await prisma.classAssignment.findUniqueOrThrow({ where: { id } });
  assert.ok(!stale.dataAt || stale.dataAt.getTime() === 0);
  assert.equal((await detail(teacher, id)).board, null);
  assert.equal(stale.readFailures, 1);
  assert.equal((await call("claim", { mode: "SEND" })).job, null);
  await prisma.classAssignment.update({ where: { id }, data: { retryReadAt: new Date(0) } });
  const archived = await call("claim", { mode: "SEND" });
  assert.equal(archived.kind, "READ");
  await finish(archived, { invalidAssignment: true, error: "Archived" });
  await assert.rejects(detail(teacher, id));
  await assert.rejects(status(ta, id, new URLSearchParams()));
  await call("sync", { mode: "SEND", at: Date.now(), classes: [{ ...mock, staff }] });
  await assert.rejects(change(admin, id, "draft", edit("Vắng")));
  await assert.rejects(detail(teacher, id));
  await prisma.classAssignment.update({
    where: { id },
    data: { retryReadAt: new Date(0), openedAt: new Date(0) },
  });
  const verified = await call("claim", { mode: "SEND" });
  assert.equal(verified.kind, "READ");
  await assert.rejects(detail(teacher, id));
  await finish(verified, { board });
  assert.equal((await detail(teacher, id)).board?.cycle, board.cycle);
  // Exercise the real signed routes with two classes on one campus, no external HTTP.
  process.env.CLASS_WEB_MAX_MODE = "READ_ONLY";
  const key = randomUUID();
  process.env.CLASS_WEB_SECRET_NTL = key;
  async function route(op: string, data: unknown, expected = 200) {
    const time = String(Math.floor(Date.now() / 1000)),
      nonce = randomUUID(),
      body = JSON.stringify(data);
    const signature = createHmac("sha256", key)
      .update(["NTL", op, time, nonce, body].join("\n"))
      .digest("hex");
    const req = new Request("http://localhost/api/internal/class-web/" + op, {
      method: "POST",
      body,
      headers: {
        "X-Class-Branch": "NTL",
        "X-Class-Time": time,
        "X-Class-Nonce": nonce,
        "X-Class-Signature": signature,
      },
    });
    const res = await POST(req, { params: Promise.resolve({ op }) });
    const value = await res.json();
    assert.equal(res.status, expected, op + ": " + JSON.stringify(value));
    return value;
  }
  const second = { ...mock, code: "WW00002", profileId: "C".repeat(30), staff };
  const first = { ...mock, staff };
  const setDirectory = (row: typeof second) =>
    prisma.weWinAcademicSnapshot.updateMany({
      where: { branch: "NTL", section: "directory" },
      data: { payload: [mock, row] },
    });
  await setDirectory(second);
  let stamp = Date.now() + 5;
  const ro = { mode: "READ_ONLY" };
  await route("sync", { ...ro, at: stamp++, classes: [first, second] });
  await prisma.classAssignment.update({
    where: { id: sibling },
    data: { openedAt: new Date(), dataAt: null },
  });
  const stray = await route("claim", { ...ro, scope: [second.code] });
  assert.equal(stray.code, second.code);
  const original = await prisma.classAssignment.findUniqueOrThrow({ where: { id: sibling } });
  await route("pilot", { ...pilot, at: stamp++, classes: [first] });
  const released = await prisma.classSyncJob.findUniqueOrThrow({ where: { id: stray.job } });
  assert.equal(released.state, "DONE");
  assert.equal(released.lease, null);
  await route(
    "result",
    { job: stray.job, lease: stray.lease, error: "Missing", invalidAssignment: true },
    409,
  );
  for (const scope of [undefined, [second.code], [first.code, second.code]]) {
    assert.equal((await route("claim", { ...ro, scope })).job, null);
  }
  await prisma.classAssignment.update({ where: { id }, data: { openedAt: new Date(), dataAt: null } });
  const scoped = await route("claim", { ...ro, scope: [first.code] });
  assert.equal(scoped.code, first.code);
  await route(
    "result",
    {
      job: scoped.job,
      lease: scoped.lease,
      scope: [second.code],
      error: "Missing",
      invalidAssignment: true,
    },
    409,
  );
  await route("result", { job: scoped.job, lease: scoped.lease, scope: [first.code], board });
  assert.deepEqual(await prisma.classAssignment.findUniqueOrThrow({ where: { id: sibling } }), original);
  const moved = { ...second, profileId: "D".repeat(30) };
  await setDirectory(moved);
  const prior = await prisma.classAssignment.findUniqueOrThrow({ where: { id } });
  await route(
    "pilot",
    { ...pilot, at: stamp++, scope: [first.code, second.code], classes: [first, moved] },
    409,
  );
  assert.deepEqual(await prisma.classAssignment.findUniqueOrThrow({ where: { id } }), prior);
  const updated = await route("sync", { ...ro, at: stamp, classes: [moved, first] });
  assert.deepEqual(updated.rejected, [second.code]);
  assert.equal(updated.active, 1);
  assert.equal(
    (await prisma.classAssignment.findUniqueOrThrow({ where: { id } })).observedAt.getTime(),
    stamp,
  );
  const isolated = await prisma.classAssignment.findUniqueOrThrow({ where: { id: sibling } });
  assert.equal(isolated.active, false);
  assert.equal(isolated.profileId, second.profileId);
  // Restore both files; only one belongs to this pilot generation.
  await setDirectory(second);
  await route("sync", { ...ro, at: ++stamp, classes: [first, second] });
  await prisma.classAssignment.updateMany({
    where: { branch: "NTL" },
    data: { openedAt: null, dataAt: null },
  });
  await route("pilot", { ...pilot, at: ++stamp, classes: [first] });
  process.env.CLASS_WEB_PRELOAD_XVNT = "true";
  assert.equal((await route("claim", ro)).job, null);
  process.env.CLASS_WEB_PRELOAD_NTL = "true";
  assert.equal((await route("claim", { ...ro, scope: [second.code] })).job, null);
  const warm = await route("claim", ro);
  assert.equal(warm.code, first.code);
  assert.equal(warm.kind, "READ");
  assert.equal(
    (await prisma.classSyncJob.findUniqueOrThrow({ where: { id: warm.job } })).actor,
    "preload",
  );
  // Same class, new generation: stale job may neither block nor overwrite its successor.
  await route("pilot", { ...pilot, at: ++stamp, classes: [first] });
  assert.equal((await route("claim", ro)).job, null);
  await prisma.classAssignment.update({ where: { id }, data: { retryReadAt: new Date(0) } });
  const replacement = await route("claim", ro);
  assert.equal(replacement.code, first.code);
  assert.notEqual(replacement.job, warm.job);
  await route("result", { job: warm.job, lease: warm.lease, board }, 409);
  await route("result", { job: replacement.job, lease: replacement.lease, board });
  await route("sync", { ...ro, at: ++stamp, classes: [first, second] });
  assert.equal((await route("claim", ro)).job, null, "budget spans scopes and sync generations");
  assert.equal((await detail(ta, sibling)).readState, "queued");
  const cold = await route("claim", ro);
  assert.equal(cold.code, second.code, "foreground reads bypass preload budget");
  await route("result", { job: cold.job, lease: cold.lease, error: "Source unavailable" });
  assert.equal((await detail(ta, sibling)).readState, "error");
  assert.equal((await detail(ta, sibling)).board, null);
  await prisma.classAssignment.update({
    where: { id },
    data: { openedAt: new Date(), dataAt: new Date(0) },
  });
  const failure = await route("claim", ro);
  assert.equal(failure.code, first.code);
  await route("result", { job: failure.job, lease: failure.lease, error: "Private source error" });
  const cached = await detail(teacher, id);
  assert.equal(cached.readState, "stale");
  assert.equal(cached.board?.cycle, board.cycle);
  assert.deepEqual(cached.board?.excluded, []);
  assert.ok(cached.retryAt && cached.retryAt.getTime() > Date.now());
  assert.ok(!JSON.stringify(cached).includes("Private source error"));
  assert.equal(cached.canEdit || cached.canPublish || cached.canDiscard, false);
  await assert.rejects(change(admin, id, "draft", edit("Vắng")));
  await assert.rejects(detail(other, id));
  assert.equal((await route("claim", ro)).job, null);
  await prisma.classAssignment.update({ where: { id }, data: { retryReadAt: new Date(0) } });
  const recovery = await route("claim", ro);
  await route("result", { job: recovery.job, lease: recovery.lease, board });
  const restored = await detail(teacher, id);
  assert.equal(restored.readState, "ready");
  assert.equal(restored.retryAt, null);
  assert.equal(restored.readProblem, false);
  assert.equal((await prisma.classAssignment.findUniqueOrThrow({ where: { id } })).readFailures, 0);
  console.log("PASS: scoped preload, rolling budget, release, cache, backoff and recovery");
  delete process.env.CLASS_WEB_PRELOAD_NTL;
  const openError = "Không xử lý được lớp. IT kiểm tra kết nối, mẫu và quyền.";
  await prisma.classAssignment.update({ where: { id }, data: { dataAt: new Date(0) } });
  const opening = await route("claim", ro);
  await route("result", {
    job: opening.job,
    lease: opening.lease,
    error: openError,
    invalidAssignment: true,
  });
  await assert.rejects(detail(teacher, id), { status: 403 });
  const unavailable = await prisma.classAssignment.findUniqueOrThrow({ where: { id } });
  assert.deepEqual(unavailable.lastReadAt, restored.updatedAt);
  assert.equal(unavailable.dataAt, null);
  assert.equal(unavailable.readFailures, 1);
  await route("sync", { ...ro, at: ++stamp, classes: [{ ...first, staff: staff.slice(0, 1) }, second] });
  await assert.rejects(detail(ta, id), { status: 403 });
  const fallback = await detail(teacher, id);
  assert.equal(fallback.readState, "stale");
  assert.equal(fallback.board?.cycle, board.cycle);
  assert.equal((await route("claim", ro)).job, null);
  const due = async () => {
    await prisma.classAssignment.update({
      where: { id },
      data: { retryReadAt: new Date(0), openedAt: new Date(0) },
    });
    const read = await route("claim", ro);
    assert.equal(read.code, first.code);
    return read;
  };
  const lost = await due();
  await prisma.classSyncJob.update({ where: { id: lost.job }, data: { availableAt: new Date(0) } });
  await route("sync", { ...ro, at: ++stamp, classes: [first, second] });
  assert.equal((await route("claim", ro)).job, null);
  const delayed = await prisma.classAssignment.findUniqueOrThrow({ where: { id } });
  assert.equal(delayed.readFailures, 2);
  assert.ok(delayed.retryReadAt && delayed.retryReadAt.getTime() > Date.now() + 14 * 60000);
  await route("result", { job: lost.job, lease: lost.lease, board }, 409);
  for (const error of ["Archived", openError]) {
    const bad = await due();
    await route("result", { job: bad.job, lease: bad.lease, error, invalidAssignment: true });
    await route("sync", { ...ro, at: ++stamp, classes: [first, second] });
    await assert.rejects(detail(teacher, id), { status: 403 });
  }
  const finalRead = await due();
  await route("result", { job: finalRead.job, lease: finalRead.lease, board });
  assert.equal((await detail(teacher, id)).readState, "ready");
  await prisma.classAssignment.update({ where: { id }, data: { dataAt: new Date(0) } });
  const beforeBootstrap = await route("claim", ro);
  await route("result", {
    job: beforeBootstrap.job,
    lease: beforeBootstrap.lease,
    error: "Archived",
    invalidAssignment: true,
  });
  const bootstrap = await route("pilot", { ...pilot, at: ++stamp, classes: [first] });
  assert.equal(bootstrap.active, 1);
  assert.equal((await detail(ta, id)).board, null, "bootstrap cannot resurrect a rejected board");
  const afterBootstrap = await due();
  await route("result", { job: afterBootstrap.job, lease: afterBootstrap.lease, board });
  console.log("PASS: V2 transient open, lost result, inactive hard failures and demand retry");
  // Simulate a new preload budget window without waiting three minutes.
  await prisma.classSyncJob.updateMany({
    where: { branch: "NTL", kind: "READ", actor: "preload" },
    data: { createdAt: new Date(0) },
  });
  await prisma.classAssignment.update({
    where: { id },
    data: { openedAt: null, dataAt: null },
  });
  process.env.CLASS_WEB_PRELOAD_NTL = "true";
  const background = await route("claim", ro);
  assert.equal(background.code, first.code);
  assert.equal(
    (await prisma.classSyncJob.findUniqueOrThrow({ where: { id: background.job } })).actor,
    "preload",
  );
  await route("result", {
    job: background.job,
    lease: background.lease,
    invalidAssignment: true,
    error: "Archived",
  });
  delete process.env.CLASS_WEB_PRELOAD_NTL;
  await route("sync", { ...ro, at: ++stamp, classes: [first, second] });
  const pendingCheck = await prisma.classAssignment.findUniqueOrThrow({ where: { id } });
  assert.equal(pendingCheck.openedAt, null);
  assert.equal(pendingCheck.active, false);
  assert.equal(pendingCheck.readIssue, "RECHECK");
  assert.ok(pendingCheck.retryReadAt && pendingCheck.retryReadAt.getTime() > Date.now());
  assert.equal((await route("claim", ro)).job, null, "RECHECK must respect backoff");
  await prisma.classAssignment.update({ where: { id }, data: { retryReadAt: new Date(0) } });
  const recheck = await route("claim", ro);
  assert.equal(recheck.kind, "READ", "verification cannot depend on preload or user access");
  assert.equal(recheck.code, first.code);
  assert.equal(recheck.profileId, first.profileId);
  await assert.rejects(detail(teacher, id), { status: 403 });
  await route("result", { job: recheck.job, lease: recheck.lease, board });
  assert.equal((await detail(teacher, id)).readState, "ready");
  console.log("PASS: background failure rechecked after backoff with preload disabled");
  const archivedDay = new URLSearchParams({ day: "2025-04-03" });
  const record = {
    branch: "NTL",
    profileId: first.profileId,
    observedAt: new Date(),
    dataAt: new Date(),
    status: "ok",
    section: "attendance",
    period: "2025-04",
    payload: [
      { title: "Attendance", columns: ["Code", "Name", "03/04/2025"], rows: [["HV01", "An", "Vắng"]] },
    ],
  };
  const outside = [
    { title: "Other", columns: ["Code", "Name", "04/04/2025"], rows: [["HV02", "B", "Vắng"]] },
  ];
  await prisma.weWinAcademicSnapshot.createMany({
    data: [
      record,
      {
        ...record,
        section: "lessons",
        period: "legacy",
        payload: [{ title: "Lesson", columns: ["Date", "Topic"], rows: [["03/04/2025", "Animals"]] }],
      },
      { ...record, section: "daily", status: "error", payload: outside },
      { ...record, profileId: second.profileId, payload: outside },
      { ...record, branch: "XVNT", payload: outside },
      { ...record, period: "live", payload: outside },
    ],
  });
  const dates = await calendar(teacher, id, new URLSearchParams());
  assert.deepEqual(dates.dates, ["2025-04-03"]);
  assert.equal(dates.partial, true);
  assert.equal(dates.session, null);
  const session = (await calendar(ta, id, archivedDay)).session;
  assert.equal(session?.marks.HV01, "Vắng");
  assert.equal(session?.lesson[0], "Animals");
  // Regression: a boundary date archived under an adjacent month period must still load when selected,
  // AND an older month's archive containing the same date must NEVER overwrite the matching month's block.
  await prisma.weWinAcademicSnapshot.createMany({
    data: [
      {
        ...record,
        section: "attendance",
        period: "2026-12",
        payload: [
          {
            title: "Attendance",
            columns: ["Code", "Name", "29/11/2026", "01/12/2026"],
            rows: [["HV01", "An", "Đúng giờ", "Đúng giờ"]],
          },
        ],
      },
      {
        ...record,
        section: "attendance",
        period: "2026-11",
        payload: [
          {
            title: "Attendance",
            columns: ["Code", "Name", "01/12/2026"],
            rows: [["HV01", "An", "Vắng"]],
          },
        ],
      },
    ],
  });
  const boundaryDates = await calendar(teacher, id, new URLSearchParams());
  assert.ok(boundaryDates.dates.includes("2026-11-29"));
  assert.ok(boundaryDates.dates.includes("2026-12-01"));
  const boundarySession = (await calendar(teacher, id, new URLSearchParams({ day: "2026-11-29" }))).session;
  assert.equal(boundarySession?.marks.HV01, "Đúng giờ");
  const decSession = (await calendar(teacher, id, new URLSearchParams({ day: "2026-12-01" }))).session;
  assert.equal(decSession?.marks.HV01, "Đúng giờ");
  const feedback = new URLSearchParams({ section: "feedback" });
  assert.equal((await savedHistory(teacher, id, feedback)).data, null);
  await prisma.classPublication.create({
    data: {
      classId: id,
      unit: "T:old",
      edition: 0,
      actor: teacher.id,
      snapshot: {
        test: { label: "Bài đã lưu" },
        roster: [{ code: "HV01", name: "An" }],
        values: { "F:H:HV01": "Ôn từ mới", "F:I:HV01": "Bản lưu tháng trước" },
      },
    },
  });
  const frozen = await savedHistory(teacher, id, feedback);
  assert.match(JSON.stringify(frozen.data), /Bản lưu tháng trước/);
  await assert.rejects(savedHistory(other, id, feedback), { status: 403 });
  assert.equal((await detail(teacher, id)).roster.length, 1);
  assert.equal((await detail(admin, id)).roster.length, 2);
  await assert.rejects(calendar(other, id, archivedDay), { status: 403 });
  await assert.rejects(calendar(teacher, id, new URLSearchParams("day=2025-02-30")), { status: 400 });
  await prisma.adminUser.update({ where: { id: teacher.id }, data: { hiddenPages: ["my-classes"] } });
  await assert.rejects(calendar(teacher, id, archivedDay), { status: 403 });
  await assert.rejects(detail(teacher, id), { status: 403 });
  console.log("PASS: authenticated calendar, campus/file isolation and revoked page access");
  console.log("PASS: signed pilot → claim → result, stale lease, rollback, ALL file isolation");
  console.log(
    "PASS: duplicate publication, retry, stale lease, role changes, membership, unlock, campus & identity policies",
  );
}
check()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
