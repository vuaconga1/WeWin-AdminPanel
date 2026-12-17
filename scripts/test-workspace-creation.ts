import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import type { AdminRole } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { loadViewer } from "../src/lib/admin-users/page-permissions";
import { saveWorkspaceRecord, getWorkspaceBoard, getWorkspaceDescription } from "../src/lib/workspace/service";
loadEnvConfig(process.cwd(), true);
assert.ok(["127.0.0.1", "localhost"].includes(new URL(process.env.DATABASE_URL!).hostname));
const prefix = "ws-create-test-" + randomUUID();
const ids: string[] = [], emails: string[] = [];
const teamId = prefix;
const roles: AdminRole[] = ["ADMIN","OFFICE","ACA","MARKETING","ACCOUNTANT","LEADER","TEACHER","TA"];
async function main() {
  const recipient = prefix + "@example.test";
  emails.push(recipient);
  await prisma.hrStaff.create({data:{email:recipient,fullName:prefix},select:{id:true}});
  await prisma.workspaceTeam.create({data:{id:teamId,name:prefix,leaderEmail:"",versionToken:"1"},select:{id:true}});
  let firstTask: { id: string; updated: string } | undefined;
  for (const role of roles) {
    const email = role.toLowerCase() + "-" + recipient;
    emails.push(email);
    const account = await prisma.$transaction(async tx => {
      const row = await tx.adminUser.create({data:{email,username:prefix+"-"+role,role,passwordHash:"disabled"},select:{id:true}});
      await tx.hrStaff.create({data:{email,fullName:role},select:{id:true}});
      return row;
    });
    ids.push(account.id);
    const user = await loadViewer(account.id);
    assert.ok(user);
    const before = await getWorkspaceBoard(user);
    assert.ok(before.creation.teams.includes(prefix));
    assert.ok(before.creation.people.some(p=>p.email===recipient) || before.people.some(p=>p.email===recipient));
    const input = {name:prefix+"-"+role,teamId,start:"2026-12-17",due:"2026-12-19",description:"test",people:[]};
    const project = (await saveWorkspaceRecord(user,"projects",input)).projects.find(p=>p.name===input.name)!;
    assert.ok(project);
    const taskInput = {...input, projectId:project.id, assignees:[recipient],priority:"normal" as const,status:"todo" as const};
    const task = (await saveWorkspaceRecord(user,"tasks",taskInput)).tasks.find(t=>t.name===input.name)!;
    assert.ok(task && task.canEdit);
    assert.equal((await getWorkspaceDescription(user,"tasks",task.id)).description,"test");
    await saveWorkspaceRecord(user,"tasks",{...taskInput,id:task.id,updated:task.updated,name:input.name+" edited"});
    if (firstTask && role !== "ADMIN") {
      await assert.rejects(saveWorkspaceRecord(user,"tasks",{...taskInput,id:firstTask.id,updated:firstTask.updated}), /quyền sửa/);
    }
    if (!firstTask) firstTask = task;
    const restricted = {...user,writes:user.writes.filter(k=>k!=="workspace.tasks:create")};
    await assert.rejects(saveWorkspaceRecord(restricted,"tasks",taskInput), /quyền thực hiện/);
    console.log(role + " create, creator visibility, edit and access restrictions passed.");
  }
  assert.equal(await prisma.workspaceAssignmentMail.count({where:{assignment:{task:{createdById:{in:ids}}}}}),0);
}
main().finally(async()=>{
  await prisma.workspaceTask.deleteMany({where:{createdById:{in:ids}}});
  await prisma.workspaceProject.deleteMany({where:{createdById:{in:ids}}});
  await prisma.workspaceTeam.deleteMany({where:{id:teamId}});
  await prisma.adminUser.deleteMany({where:{id:{in:ids}}});
  await prisma.hrStaff.deleteMany({where:{email:{in:emails}}});
  await prisma.$disconnect();
}).catch(e=>{console.error(e);process.exitCode=1;});
