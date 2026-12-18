// Run only against a disposable localhost database after migrations.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { prisma } from "../../src/lib/db";
import { connector } from "../../src/server/class-web/connector";
import { change, detail, listClasses, status } from "../../src/server/class-web/classes";
import { dayVN } from "../../src/lib/class-web";

async function check() {
  const url = new URL(process.env.DATABASE_URL || "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "56671");
  assert.equal(url.username, "classweb");
  assert.equal(await prisma.adminUser.count(), 0, "Requires a fresh empty QA database");
  // SEND is enabled only in this disposable DB test, never inherited by production.
  process.env.CLASS_WEB_MAX_MODE = "SEND";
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
  const before = await prisma.classAssignment.findUniqueOrThrow({where:{id}});
  const pilot = {at:Date.now()+1,mode:"READ_ONLY",scope:[mock.code],bootstrap:true};
  const mismatch = [{...mock,staff,profileId:"Z".repeat(30)}];
  await assert.rejects(call("pilot",{...pilot,classes:mismatch}));
  await assert.rejects(call("sync",{at:pilot.at,mode:pilot.mode,classes:mismatch}));
  await assert.rejects(call("pilot",{...pilot,classes:[]}));
  assert.deepEqual(await prisma.classAssignment.findUniqueOrThrow({where:{id}}),before);
  const sibling = "NTL-WW00002";
  await prisma.classAssignment.create({data:{...before,id:sibling,code:"WW00002",profileId:"C".repeat(30),
    staff,grants:{},snapshot:undefined}});
  await call("pilot",{...pilot,classes:[{...mock,staff}]});
  assert.ok((await prisma.classAssignment.findUniqueOrThrow({where:{id:sibling}})).active);
  await call("sync",{at:Date.now()+2,mode:"SEND",classes:[{...mock,staff}]});
  assert.equal((await prisma.classAssignment.findUniqueOrThrow({where:{id:sibling}})).active,false);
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
  const ntl = async () => (await listClasses(ta)).rows.find((c) => c.id === id)!;
  assert.equal((await ntl()).pendingAttendance, 1);
  assert.equal((await ntl()).hasLesson, true);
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
      pre: (await change(user, id, "preview", req)) as { token: string; skipped: string[] },
    })),
  );
  assert.deepEqual(both[0].pre.skipped, ["HV02"]);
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
  await change(admin, id, "discard", { cycle: "test", unit: "T:mock1", reason: "Review after transfer" });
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
  const archived = await call("claim", { mode: "SEND" });
  assert.equal(archived.kind, "READ");
  await finish(archived, { invalidAssignment: true, error: "Archived" });
  await assert.rejects(detail(teacher, id));
  await assert.rejects(status(ta, id, new URLSearchParams()));
  await call("sync", { mode: "SEND", at: Date.now(), classes: [{ ...mock, staff }] });
  await assert.rejects(change(admin, id, "draft", edit("Vắng")));
  await prisma.classAssignment.update({ where: { id }, data: { dataAt: new Date(), issue: null } });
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
